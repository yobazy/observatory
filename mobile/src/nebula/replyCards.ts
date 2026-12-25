// A reply read as a card on the phone (S80), from the desktop's own reader
// (replycard.ts, shared): which reply can still be answered, what each card
// was answered with, taps one per decision, the Send bar's words, a yes/no
// card's quick buttons, and whether a card is simple enough to answer from
// Home. Pure, so its tests run under Node.
import { wroteBefore } from "@shared/nebula/heldAsks";
import { answersSaid, answerText, asksYou, readCard, type Ask, type Card } from "@shared/nebula/replycard";
import { withoutFences } from "@shared/nebula/replyBlocks";
import { formName, hasForm } from "./replyBlocks";
import { optionText } from "@shared/nebula/askOptions";

export type CardEntry = { n: number; kind: string; text: string };
export type Picks = Record<number, string>;
/** Messages that aren't you speaking: a lead's [observatory] event lines. */
export type Skip = (e: CardEntry) => boolean;

/** A message of only the app's `[observatory] …` lines, which a lead's chat
 *  shows as events, not as yours. */
export const eventLines: Skip = (e) =>
  e.kind === "you" && e.text.trim() !== "" && e.text.split("\n").every((l) => !l.trim() || l.startsWith("[observatory] "));

/** What each card reply was answered with, read from your message after it,
 *  as the desktop's Reader does: a message pointing at a reply says which
 *  first, then the answers. */
export function answeredCards(entries: CardEntry[], skip: Skip = () => false): Record<number, Picks> {
  const out: Record<number, Picks> = {};
  let reply = -1;
  for (const e of entries) {
    if (skip(e) || (e.kind === "you" && wroteBefore(e.text))) continue;
    if (e.kind === "claude" && readCard(e.text).asks.length) reply = e.n;
    else if (e.kind === "you" && reply >= 0) {
      const said = answersSaid(e.text);
      out[reply] = Object.keys(said).length ? said : answersSaid(e.text.split(/\n\s*\n/).slice(1).join("\n\n"));
      reply = -1;
    }
  }
  return out;
}

/** The latest reply while nothing you said follows it: the one whose
 *  buttons still answer. -1 when you spoke last. */
export function liveReply(entries: CardEntry[], skip: Skip = () => false): number {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (skip(e)) continue;
    if (e.kind === "you") return -1;
    if (e.kind === "claude") return e.n;
  }
  return -1;
}

/** One answer per decision: a tap picks, another letter changes it, the
 *  same letter again takes it back. */
export function togglePick(picks: Picks, n: number, letter: string): Picks {
  const next = { ...picks };
  if (next[n] === letter) delete next[n];
  else next[n] = letter;
  return next;
}

/** "1 A · 2 B", in order, for the Send bar; a written-in answer by its number. */
export function picksLine(picks: Picks): string {
  return Object.entries(picks)
    .filter(([, l]) => l.trim())
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([n, l]) => (/^[A-Z]$/.test(l) ? `${n} ${l}` : `${n}: ${l}`))
    .join(" · ");
}

/** What goes to the thread: the desktop's answerText ("1 A, 2 B. note"). */
export const replyFor = (picks: Picks, note: string) => answerText(picks, note);

export interface Quick {
  label: string;
  /** What the button sends. */
  text: string;
}

/** The one question a card asks when it has no lettered options: its only
 *  unlettered decision, else its Needs you note. */
function soleQuestion(card: Card): string | null {
  if (card.asks.some((a) => a.options.length)) return null;
  if (card.asks.length > 1) return null;
  const text = withoutFences(card.asks[0]?.text ?? card.asksNote).replace(/\*\*|__|`/g, "").trim();
  if (!text || text.includes("\n\n")) return null;
  // One question, ending the note: "Merge #12?" or "Shall I push it?"
  const marks = text.split("?").length - 1;
  return marks === 1 && /\?\s*$/.test(text) ? text : null;
}

// "Shall I push?", "Want me to merge it?", "OK to ship?": asking leave.
const LEAVE = /(^|[.:!]\s+|\n)(shall i|should i|can i|may i|want me to|do you want me to|ok to|okay to|ready (?:for me )?to|go ahead|good to go|merge|ship|push|deploy|proceed|publish|release)\b/i;
// "Is the copy right?", "Does it read well?": a plain yes or no.
const YES_NO = /(^|[.:!]\s+|\n)(is|are|was|were|do|does|did|has|have|can|could|will|would|should|shall|ok|okay|happy|good)\b/i;

/** Buttons that answer a card asking one yes/no question, sent as they
 *  are: "Go ahead" / "Not yet" for leave to do something, else "Yes" / "No".
 *  None when it offers lettered options or asks something open ("which…",
 *  "this or that"). */
export function quickReplies(card: Card): Quick[] {
  if (!asksYou(card) || hasForm(card)) return [];
  const q = soleQuestion(card);
  if (!q) return [];
  const asked = q.slice(q.lastIndexOf("\n") + 1).replace(/^[-*•\d.)\s]+/, "");
  // "Red or blue?" asks which, unless it's "…or not?".
  if (/\bor\b/i.test(asked) && !/\bor not\??\s*$/i.test(asked)) return [];
  if (/^(which|what|when|where|who|why|how)\b/i.test(asked.trim())) return [];
  if (LEAVE.test(asked)) return [{ label: "Go ahead", text: "Go ahead" }, { label: "Not yet", text: "Not yet" }];
  if (YES_NO.test(asked)) return [{ label: "Yes", text: "Yes" }, { label: "No", text: "No" }];
  return [];
}

/** Lettered decisions that still take a tap: not ones a later reply asked
 *  again. */
export const liveAsks = (card: Card): Ask[] => card.asks.filter((a) => a.options.length && !a.superseded);

/** Short enough to answer from Home without opening the thread: up to
 *  three lettered decisions with up to four short options each, and no
 *  Needs you item without options; or a yes/no question. */
export function answerableInline(card: Card): boolean {
  if (quickReplies(card).length) return true;
  if (hasForm(card)) return false;
  const asks = liveAsks(card);
  if (!asks.length || asks.length > 3 || asks.length !== card.asks.filter((a) => !a.superseded).length) return false;
  // Something else to do, listed beside the decisions ("- Restart the plugin").
  if (/^\s*([-*•]|\d+[.)])\s/m.test(card.asksNote)) return false;
  return asks.every((a) => a.options.length <= 4 && a.options.every((o) => optionText(o).length <= 48));
}

/** The decisions you picked are still asked the same way in `now`: same
 *  number, question and options. If the reply changed under you, nothing
 *  is sent, as on the desktop. */
export function sameAsks(was: Card, now: Card, picks: Picks): boolean {
  const key = (a: Ask) => JSON.stringify([a.text, a.options.map((o) => [o.letter, optionText(o)])]);
  return Object.keys(picks).every((k) => {
    const a = was.asks.find((x) => x.n === Number(k));
    const b = now.asks.find((x) => x.n === Number(k));
    return !!a && !!b && key(a) === key(b);
  });
}

/** What a waiting card says on Home's row: its headline, else its first
 *  decision, else its Needs you note's first line. */
export function cardWhy(card: Card): string {
  const form = formName(card);
  const first = card.asks[0]?.text ?? (form ? `Fill in ${form}` : withoutFences(card.asksNote).split("\n").find((l) => l.trim())) ?? "";
  return (card.headline ?? withoutFences(first)).replace(/\*\*|__|`/g, "").trim();
}
