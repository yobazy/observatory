// What you've picked and typed on each Decisions card (Inbox.tsx), kept
// apart from the cards so it survives moving between them, and what each
// would send. The queue beside the card reads it too.

import { withoutFences } from "./replyBlocks.ts";
import { ENDS_MARKED, MARKED, answerText, suggested, typedAnswers, type Ask, type Card } from "./replycard.ts";
import { optionText } from "./askOptions.ts";
import { turnedDown, turnedDownWords } from "./turnDown.ts";
import { askHash, seenOf, stalePicks, type Seen } from "./askVersions.ts";

/** Your answer to one card so far. */
export interface Answer {
  /** Taps on the latest reply's options, by decision. "" is a tap undone. */
  picks: Record<number, string>;
  /** The reply box. */
  draft: string;
  /** The card those words were begun on, and the first thing it asked. */
  wrote?: { on: string; question: string };
  /** Taps on decisions earlier replies left open, by reply then decision. */
  back: Record<number, Record<number, string>>;
  /** Which version of each decision a pick was made on. */
  seen: Record<number, Seen>;
  /** Decisions whose pick was dropped because the card changed under it,
   *  marked until you pick on them again. */
  changed: number[];
}

export const NO_ANSWER: Answer = { picks: {}, draft: "", back: {}, seen: {}, changed: [] };

/** The answer with `picks` taken on reply `entry`'s card as it is now. */
export function withPicks(a: Answer, card: Card, entry: number, picks: Record<number, string>): Answer {
  const seen = { ...a.seen };
  for (const [n, l] of Object.entries(picks)) {
    const at = l ? seenOf(card, entry, Number(n)) : null;
    if (at) seen[Number(n)] = at;
    else delete seen[Number(n)];
  }
  return { ...a, picks, seen, changed: a.changed.filter((n) => !picks[n]) };
}

/** Which version of its card a thread shows: the reply, and all it asks. */
const versionOf = (card: Card | null, entry: number) => [entry, ...(card?.asks ?? []).map(askHash)].join(":");

/** The answer with `draft` in its box. The words keep the card they were begun
 *  on, however much they change, until the box is empty or `meant` says
 *  they're for reply `entry`'s card. */
export function withDraft(a: Answer, card: Card | null, entry: number, draft: string, meant = false): Answer {
  if (!draft.trim()) return { ...a, draft, wrote: undefined };
  if (a.draft.trim() && !meant) return { ...a, draft };
  return { ...a, draft, wrote: { on: versionOf(card, entry), question: firstQuestion(card)?.text ?? "" } };
}

/** The words in the box were written for a card that isn't the one up now:
 *  "no, leave it" mustn't answer whatever its thread asks next. */
export const draftStale = (card: Card | null, entry: number, a: Answer): boolean => !!a.draft.trim() && !!a.wrote && a.wrote.on !== versionOf(card, entry);

/** Picks made on a version of the card that isn't the one up now. */
export const staleIn = (card: Card | null, entry: number, a: Answer): number[] => stalePicks(a.picks, a.seen, entry, card);

/** The answer without the picks in `stale`, which are marked as changed. */
export function dropStale(a: Answer, stale: number[]): Answer {
  if (!stale.length) return a;
  const picks = Object.fromEntries(Object.entries(a.picks).filter(([n]) => !stale.includes(Number(n))));
  const seen = Object.fromEntries(Object.entries(a.seen).filter(([n]) => !stale.includes(Number(n))));
  return { ...a, picks, seen, changed: [...new Set([...a.changed, ...stale])] };
}

/** dropStale, with what you wrote as an answer kept: it moves to the box, as
 *  words for an earlier question. Only the picks go. */
export function keepWritten(a: Answer, stale: number[]): Answer {
  const words = stale.map((n) => a.picks[n]?.trim() ?? "").map((t) => turnedDown(t) ?? t).filter((t) => t && !/^[A-Z]$/.test(t));
  const left = dropStale(a, stale);
  if (!words.length) return left;
  return { ...left, draft: [a.draft.trim(), ...words].filter(Boolean).join("\n"), wrote: { on: "earlier", question: "" } };
}

/** An earlier reply's decisions still open, as Decisions lists them. */
export interface Earlier {
  entry: number;
  quote: string;
  asks: Ask[];
}

/** Each earlier reply's answers said against it, as the Read view does. Each
 *  line names its reply: one without a name isn't read as an answer to it. */
export function backLines(earlier: Earlier[], a: Answer): string[] {
  return earlier
    .map((d) => [d.quote, answerText(a.back[d.entry] ?? {}, "")] as const)
    .filter(([, said]) => said)
    .flatMap(([quote, said]) => said.split("\n").map((line) => `About your reply that starts "${quote}": ${line}`));
}

/** What Send would send: the latest reply's answers and anything typed, then
 *  answers to earlier replies in a paragraph of their own. Empty when
 *  there's nothing to send. */
export function outgoing(earlier: Earlier[], a: Answer): string {
  return [answerText(a.picks, a.draft), backLines(earlier, a).join("\n")].filter(Boolean).join("\n\n");
}

/** Whether an answer can still go, by what its thread asks `now` (undefined
 *  when it can't be read, null when it asks nothing): the decisions that
 *  changed under a pick, none when it's as it was, "words" when what you
 *  typed was for another card, or "moved" when the thread went on and a bare
 *  "1 A" would answer nothing. */
export function standing(card: Card | null, entry: number, a: Answer, now: { n: number; card: Card } | null | undefined): number[] | "moved" | "words" {
  // Can't read it: what's on screen is the best there is.
  if (now === undefined) return staleIn(card, entry, a);
  if (now) {
    const stale = stalePicks(a.picks, a.seen, now.n, now.card);
    return !stale.length && draftStale(now.card, now.n, a) ? "words" : stale;
  }
  const picked = Object.values(a.picks).some((l) => l.trim()) || Object.keys(typedAnswers(card, a.draft).picks).length > 0;
  return picked ? "moved" : [];
}

const plain = (s: string) =>
  s
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** What Send sends once the thread has gone on: each pick with the question
 *  it answers and the option in its own words, since nothing's asked now. */
export function outgoingLate(card: Card, earlier: Earlier[], a: Answer): string {
  const typed = typedAnswers(card, a.draft);
  const picks: Record<number, string> = { ...typed.picks, ...Object.fromEntries(Object.entries(a.picks).filter(([, l]) => l.trim())) };
  const asked = (text: string) => `You asked earlier: "${plain(text)}" My answer: `;
  const said = card.asks
    .filter((q) => picks[q.n])
    .map((q) => {
      const o = q.options.find((x) => x.letter === picks[q.n]);
      return asked(q.text) + (o ? `${o.letter}, ${plain(o.label)}` : picks[q.n].trim());
    });
  const words = typed.rest.trim();
  const rest = words && !said.length && card.asks.length ? asked(card.asks[0].text) + words : words;
  return [said.join("\n"), rest, backLines(earlier, a).join("\n")].filter(Boolean).join("\n\n");
}

/** The latest reply's decisions a half-given answer says nothing about, by
 *  number: some picked and these not. Words with no pick at all answer the
 *  reply as a whole, and an answer to nothing leaves none out. `words`: a
 *  "yes" may answer one; not a lead's, which only letters do. */
export function unanswered(card: Card | null, earlier: Earlier[], a: Answer, words = true): number[] {
  if (!card || !outgoing(earlier, a)) return [];
  const typed = typedAnswers(card, a.draft, words);
  const picks: Record<number, string> = { ...typed.picks, ...Object.fromEntries(Object.entries(a.picks).filter(([, l]) => l.trim())) };
  if (!Object.keys(picks).length && a.draft.trim()) return [];
  return card.asks.filter((q) => (q.options.length || q.own) && !q.superseded && !picks[q.n]).map((q) => q.n);
}

/** "Decision 2 is unanswered", "Decisions 2 and 3 are unanswered". */
export function unansweredLine(ns: number[]): string {
  if (ns.length === 1) return `Decision ${ns[0]} is unanswered`;
  return `Decisions ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]} are unanswered`;
}

/** The card as Decisions shows it: "(recommended)" comes off the option's
 *  words, which say it beside them, and the option stays the one recommended. */
export function unmarked(card: Card): Card {
  const clean = (s: string) => s.replace(MARKED, "\0").replace(/\s*\0(?=[.,;:])|\0/, "").replace(ENDS_MARKED, "").replace(/\s{2,}/g, " ").trim();
  const asks = card.asks.map((q) => {
    const marked = q.options.find((o) => MARKED.test(optionText(o)) || ENDS_MARKED.test(optionText(o)));
    if (!marked || suggested(card)[q.n] !== marked.letter) return q;
    // The one in bold is a card's pick too (`suggested`).
    return { ...q, options: q.options.map((o) => (o === marked ? { ...o, label: clean(o.label) || o.label, detail: o.detail && (clean(o.detail) || undefined), bold: true } : { ...o, bold: false })) };
  });
  return { ...card, asks };
}

/** The card's own recommendation, as taps, when you haven't started on it:
 *  nothing picked, typed or answered against an earlier reply. */
export function recommendedFor(card: Card, a: Answer): Record<number, string> {
  const started = Object.values(a.picks).some(Boolean) || a.draft.trim() || Object.values(a.back).some((b) => Object.values(b).some(Boolean));
  return started ? {} : suggested(card);
}

/** The first question a card asks, in plain words for one line: its bold
 *  lead and Markdown taken off. "+2" counts the ones after it. */
export function firstQuestion(card: Pick<Card, "asks"> | null): { text: string; more: number } | null {
  const asks = card?.asks ?? [];
  if (!asks.length) return null;
  const text = asks[0].text
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return { text, more: asks.length - 1 };
}

/** What you picked, in the options' own words, for checking a card's answer
 *  from the queue without opening it: "commit & push · yes". Written-in
 *  answers read as written; anything typed comes last, in quotes. */
export function pickedWords(card: Pick<Card, "asks"> | null, a: Pick<Answer, "picks" | "draft">): string {
  const plain = (s: string) =>
    s
      .replace(/(\*\*|__|`)/g, "")
      .replace(/\s*\(recommended[^)]*\)\s*/i, " ")
      .replace(/\s+/g, " ")
      .trim();
  const words = Object.entries(a.picks)
    .filter(([, l]) => l.trim())
    .sort(([x], [y]) => Number(x) - Number(y))
    .map(([n, l]) => {
      const change = turnedDown(l);
      if (change !== null) return turnedDownWords(change);
      const opt = card?.asks.find((q) => q.n === Number(n))?.options.find((o) => o.letter === l);
      return opt ? plain(opt.label) || l : /^[A-Z]$/.test(l) ? `${n}${l}` : plain(l);
    });
  const typed = a.draft.trim();
  return [...words, typed && `“${typed}”`].filter(Boolean).join(" · ");
}

/** What a finished thread's reply asks, in a line, for the lists it waits in. */
export const replyAsks = (w: { card: Card | null; earlier: readonly unknown[] }): string =>
  firstQuestion(w.card)?.text ??
  (w.earlier.length ? "Decisions left open earlier" : (withoutFences(w.card?.asksNote ?? "").split("\n").find((l) => l.trim()) ?? "Waits on your reply").replace(/(\*\*|__|`)/g, ""));
