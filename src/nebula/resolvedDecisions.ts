// Decisions you answered, for the Decisions panel's folded "Resolved · N" at
// the end of its queue: what was asked, what you said and when, kept a day.
// Answers sent from the panel and from a thread's Read view both come through
// `answeredList`, so a row reads the same whichever you used. The pure part;
// resolvedStore.ts keeps the list in localStorage.

import { CATCH_UP, readCard, typedAnswers, type Card } from "./replycard.ts";
import { firstQuestion, NO_ANSWER, pickedWords, type Answer, type Earlier } from "./inboxAnswers.ts";
import type { Waiting } from "./waiting.ts";

export interface Resolved {
  /** The thread's agent id. */
  id: string;
  /** Its name when you answered, for a thread gone since. */
  name: string;
  /** What it asked: its first question, or what a terminal prompt was about. */
  question: string;
  /** What you picked or typed, short; empty for a terminal prompt's key. */
  said: string;
  at: number;
}

/** How long an answered decision stays under Resolved. */
export const RESOLVED_MS = 24 * 60 * 60_000;
const KEEP = 100;

const fresh = (r: Resolved, now: number) => now - r.at < RESOLVED_MS;

/** `list` with `r` at the front, the same answer recorded twice once, and
 *  anything older than a day dropped. */
export function withResolved(list: Resolved[], r: Resolved, now: number): Resolved[] {
  const same = (x: Resolved) => x.id === r.id && x.question === r.question && x.said === r.said && Math.abs(x.at - r.at) < 5_000;
  return [r, ...list.filter((x) => !same(x))].filter((x) => fresh(x, now)).slice(0, KEEP);
}

/** What's answered in the last day, newest first. */
export const resolvedSince = (list: Resolved[], now: number): Resolved[] => list.filter((r) => fresh(r, now)).sort((a, b) => b.at - a.at);

export function readResolved(raw: string | null): Resolved[] {
  try {
    const got = JSON.parse(raw ?? "[]");
    if (!Array.isArray(got)) return [];
    return got.filter(
      (r): r is Resolved =>
        typeof r?.id === "string" && typeof r?.name === "string" && typeof r?.question === "string" && typeof r?.said === "string" && typeof r?.at === "number",
    );
  } catch {
    return [];
  }
}

/** A thread you answered, as both places that send answers know it. */
export interface Answering {
  /** The thread's agent id and name. */
  id: string;
  name: string;
  /** Its latest reply's card. */
  card: Card | null;
  /** Decisions earlier replies left open. */
  earlier: Earlier[];
  /** It stopped on a prompt in its terminal: what it said this turn, and
   *  what you'd asked it. */
  prompt: { said: string; asked: string } | null;
}

/** A Decisions card's thread, as `resolvedOf` takes it. */
export const answeringOf = (w: Waiting): Answering => ({
  id: w.agent.id,
  name: w.agent.name,
  card: w.card,
  earlier: w.earlier,
  prompt: w.prompt ? { said: w.said, asked: w.asked } : null,
});

/** What a thread stopped on a prompt is about, for its queue row: the
 *  headline of what it said this turn, else what you asked it. */
export function promptLine(said: string, asked: string): string {
  const head = said ? (readCard(said).headline ?? said.split("\n").find((l) => l.trim()) ?? "") : "";
  const text = (head || (asked.trim() === CATCH_UP ? "" : asked)).replace(/(\*\*|__|`)/g, "").replace(/\s+/g, " ").trim();
  return text || "A choice in its terminal";
}

const picked = (p: Record<number, string>) => Object.fromEntries(Object.entries(p).filter(([, l]) => l.trim()));

/** The row an answer makes: the latest card's first question and what you
 *  picked, in the options' words ("2 a" typed in the box reads as the option
 *  too). An answer only to earlier replies says what the first of those
 *  asked, and what you picked on it. */
export function resolvedOf(t: Answering, answer: Answer | null, at: number): Resolved {
  const row = (question: string, said: string): Resolved => ({ id: t.id, name: t.name, question, said, at });
  if (t.prompt) return row(promptLine(t.prompt.said, t.prompt.asked), "");
  const a = answer ?? NO_ANSWER;
  const typed = typedAnswers(t.card, a.draft);
  const own = { ...a, picks: { ...typed.picks, ...picked(a.picks) }, draft: typed.rest };
  const back = t.earlier.map((d) => ({ d, picks: picked(a.back[d.entry] ?? {}) })).find((b) => Object.keys(b.picks).length);
  if (back && !Object.keys(own.picks).length) {
    const asks = back.d.asks.filter((q) => back.picks[q.n]);
    return row(firstQuestion({ asks })?.text ?? "", pickedWords({ asks }, { ...own, picks: back.picks }));
  }
  const q = firstQuestion(t.card);
  return row(q?.text ?? (t.earlier.length ? "Decisions left open earlier" : "Waits on your reply"), answer ? pickedWords(t.card, own) : "");
}

/** Every send of an answer, from Decisions or a thread's Read view: `list`
 *  with its row in front, the same answer recorded by both within a few
 *  seconds kept once. */
export const answeredList = (list: Resolved[], t: Answering, answer: Answer | null, now: number): Resolved[] =>
  withResolved(list, resolvedOf(t, answer, now), now);

/** What a send from a thread's Read view answers, as Decisions keeps it:
 *  the latest card's picks (tapped, picked for you, or typed as "2 a") and
 *  earlier replies' decisions answered from the tray over the box, whose
 *  lines say "About your reply that starts …". Null when it answers none:
 *  a message that picks nothing is a message, not a decision answered. */
export function readerAnswer(card: Card | null, picks: Record<number, string>, draft: string, earlier: Earlier[]): Answer | null {
  const back: Record<number, Record<number, string>> = {};
  const rest: string[] = [];
  for (const line of draft.split("\n")) {
    const d = earlier.find((e) => line.startsWith(about(e.quote)));
    if (!d) {
      rest.push(line);
      continue;
    }
    const said = answersAbout(line.slice(about(d.quote).length), d);
    if (Object.keys(said).length) back[d.entry] = { ...back[d.entry], ...said };
  }
  const typed = rest.join("\n").trim();
  const latest = card?.asks.some((a) => a.options.length) && Object.keys({ ...picked(picks), ...typedAnswers(card, typed).picks }).length > 0;
  if (!latest && !Object.keys(back).length) return null;
  return { ...NO_ANSWER, picks: picked(picks), draft: typed, back };
}

/** How the tray, and Decisions' `backLines`, start an earlier reply's answers. */
const about = (quote: string) => `About your reply that starts "${quote}": `;

/** The tray's "2 B" or "2: decline", kept to decisions that reply asked. */
function answersAbout(text: string, d: Earlier): Record<number, string> {
  const m = /^(\d+)(?: ([A-Z])|: (.+))$/.exec(text.trim());
  if (!m || !d.asks.some((a) => a.n === Number(m[1]))) return {};
  return { [Number(m[1])]: m[2] ?? m[3].trim() };
}
