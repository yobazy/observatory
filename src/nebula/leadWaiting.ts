// What a project's lead waits on you for, as one entry in Decisions: the
// questions open on its desk (leadDesk.ts), numbered, each with its letters
// and the lead's own pick. One rule for the Mac, the phone and the count on
// the phone's icon, so a lead is listed and counted once and the same
// everywhere. An answer goes to its question on the desk, never as "1 A"
// typed to a thread. Pure, so its tests run under Node.
import { askHash, type Seen } from "./askVersions.ts";
import type { Answer } from "./inboxAnswers.ts";
import { answerLine, answerWords, openQuestions, readDesk, type DeskEntry, type DeskQuestion } from "./leadDesk.ts";
import { readCard, typedAnswers, type Ask, type Card } from "./replycard.ts";
import { promptOnly, waitingFrom, type Waiting } from "./waiting.ts";

type Picks = Record<number, string>;

/** A question as a card's decision. The option the lead would pick is in
 *  bold, which is how a card says so (suggested()). */
function askOf(q: DeskQuestion, n: number): Ask {
  const bare = (s: string) => s.replace(/[?.!\s]+$/, "").toLowerCase();
  const name = bare(q.name) === bare(q.text) ? "" : `**${q.name}.** `;
  const wait = q.wait ? ` Until you answer, ${/[.!?]$/.test(q.wait) ? q.wait : `${q.wait}.`}` : "";
  const why = q.why ? ` ${/[.!?]$/.test(q.why) ? q.why : `${q.why}.`}` : "";
  const aside = `${why}${wait}`.trim();
  return { n, text: `${name}${q.text}${why}${wait}`, ...(aside ? { aside } : {}), ...(name ? { name: q.name } : {}), options: q.options.map((o) => ({ ...o, bold: o.letter === q.pick })), ...(q.options.length ? {} : { own: true }) };
}

/** A number for these questions as they're worded: another when one is
 *  answered, added or asked differently, so what was picked, put off or put
 *  away for them never lands on others. The same on every machine. */
function numberOf(questions: readonly DeskQuestion[], asks: readonly Ask[]): number {
  let h = 0x811c9dc5;
  for (const [i, q] of questions.entries()) for (const c of `${q.id}@${q.askedAt}:${askHash(asks[i])}\n`) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193);
  return h >>> 1;
}

/** `agent`, a project's lead, with these questions open; null with none. */
export function leadWaiting(agent: Waiting["agent"], open: readonly DeskQuestion[]): Waiting | null {
  if (!open.length) return null;
  const asks = open.map((q, i) => askOf(q, i + 1));
  const card: Card = { ...readCard(""), asks };
  return { agent, prompt: false, said: "", asked: "", earlier: [], n: numberOf(open, asks), card, lead: { questions: [...open] } };
}

/** What a project's lead waits on you for, from its log: a prompt in its
 *  terminal, as for any thread, else what's open on its desk. */
export function leadFrom(agent: Waiting["agent"], entries: readonly DeskEntry[]): Waiting | null {
  if (agent.status === "needs_feedback") return { ...(waitingFrom(agent, [...entries]) ?? promptOnly(agent)), lead: { questions: [] } };
  return leadWaiting(agent, openQuestions(readDesk(entries)));
}

/** One answer: its question, what was picked (a letter, Decline or your own
 *  words under Other), and a note that goes with it. */
export interface LeadAnswer {
  n: number;
  q: DeskQuestion;
  pick: string;
  note: string;
}

export interface LeadPlan {
  answers: LeadAnswer[];
  /** What you typed that answers nothing: a message of your own to the
   *  lead. The questions stay open. */
  words: string;
}

/** What sending `picks` and `draft` on a lead's card says. Only a letter (or
 *  Decline, or words written in under a question's Other) answers one that
 *  has letters; words beside a single answer go with it as its note. */
export function leadPlan(w: Pick<Waiting, "card" | "lead">, picks: Picks, draft: string): LeadPlan {
  const typed = typedAnswers(w.card, draft, false);
  const all: Picks = { ...typed.picks, ...Object.fromEntries(Object.entries(picks).filter(([, l]) => l.trim())) };
  const answers = (w.lead?.questions ?? []).flatMap((q, i): LeadAnswer[] => {
    const pick = all[i + 1]?.trim();
    // A letter it doesn't offer was written in under Other: your own words,
    // as on its desk.
    return pick ? [{ n: i + 1, q, pick, note: "" }] : [];
  });
  const rest = typed.rest.trim();
  // It offers no letters, and it's the only one: your words are its answer.
  const only = w.lead?.questions.length === 1 ? w.lead.questions[0] : null;
  if (only && !only.options.length && rest && !answers.length) return { answers: [{ n: 1, q: only, pick: rest, note: "" }], words: "" };
  if (answers.length === 1 && rest) return { answers: [{ ...answers[0], note: rest }], words: "" };
  return { answers, words: rest };
}

/** An answer as its lead gets it: a line tied to its question. */
export const planLine = (a: LeadAnswer) => answerLine(a.q, answerWords(a.q, a.pick, a.note));

/** "/model opus" or "! git status": the CLI takes the line as it is, so nothing goes under it. */
export const COMMAND = /^(?:\/[\w:-]+(?:\s|$)|!)/;

/** All of it as one message: your words, then the answers, a line each. */
export function planText({ words, answers }: LeadPlan): string {
  const parts = [words, answers.map(planLine).join("\n")].filter(Boolean);
  return (COMMAND.test(words) ? parts.reverse() : parts).join("\n\n");
}

/** Where each of `picks`, made on `was`, is on `now`: a question answered or
 *  asked beside it moves its number. One that's gone or asks something
 *  else has none. */
export function movePicks(was: Pick<Card, "asks"> | null, now: Pick<Card, "asks"> | null, picks: Picks): Picks {
  const at = new Map((now?.asks ?? []).map((a) => [askHash(a), a.n]));
  return Object.fromEntries(
    Object.entries(picks).flatMap(([n, l]) => {
      const a = was?.asks.find((x) => x.n === Number(n));
      const to = a && at.get(askHash(a));
      return to ? [[to, l]] : [];
    }),
  );
}

/** Your answer so far, on a lead's card as it is now: each pick goes with
 *  its question when another is answered or asked. One whose question is
 *  gone or reworded stays under its number, as a pick on another version. */
export function onLeadCard(w: Waiting, a: Answer): Answer {
  if (!w.lead || w.prompt || Object.values(a.seen).every((s) => s.entry === w.n)) return a;
  const picks: Picks = {};
  const seen: Record<number, Seen> = {};
  const left: number[] = [];
  for (const [k, l] of Object.entries(a.picks)) {
    const s = a.seen[Number(k)];
    const to = s && w.card?.asks.find((x) => askHash(x) === s.hash);
    if (!to) left.push(Number(k));
    else (picks[to.n] = l), (seen[to.n] = { entry: w.n, hash: s.hash });
  }
  // Number `k` may be another question by now, with a pick of its own.
  for (const k of left) if (!(k in picks) && w.card?.asks.some((x) => x.n === k)) (picks[k] = a.picks[k]), a.seen[k] && (seen[k] = a.seen[k]);
  return { ...a, picks, seen };
}

/** The answers whose question isn't open as it was, by number, when the
 *  lead's desk is read again just before they go. */
export const goneFrom = (now: Pick<Waiting, "card"> | null, was: Pick<Waiting, "card">, answers: readonly LeadAnswer[]): number[] =>
  answers.filter(({ n }) => !Object.keys(movePicks(was.card, now?.card ?? null, { [n]: "A" })).length).map(({ n }) => n);
