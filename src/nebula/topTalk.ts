// The top lead's and the assistant's chat as a talk between you two
// (LeadTalk.tsx): the log without what the app and other threads put in it,
// so an update doesn't end the decisions you haven't answered, and how many
// of those there are. Free of the app, so its tests run under plain Node.
import { checkedCommand, isVerdict } from "./leadChecks.ts";
import { withoutActions } from "./leadActions.ts";
import { isOpening, threadQuestion } from "./chatAside.ts";
import { answersSaid, answerText, openDecisions, readCard, type Ask } from "./replycard.ts";
import { splitAsks } from "./projectChat.ts";
import { splitHeld } from "./leadWake.ts";

type Said = { n: number; kind: string; text: string; at: number };

/** An unanswered decision older than this has been overtaken: a lead's
 *  session runs for weeks. */
export const STALE_S = 3 * 24 * 60 * 60;

const choices = (text: string) => readCard(text).asks.filter((a) => a.options.length);
/** How much a reply waits on you for: its choices, and what it asks in words. */
const asked = (text: string) => choices(text).length + splitAsks(text).asks.length;

/** Your words and what was said to them, in order. What it said to an event
 *  counts too, but for a reply with nothing to decide while one before it
 *  still waits on you: that one stays the latest. */
export function talkOf<T extends Said>(entries: readonly T[]): T[] {
  const out: T[] = [];
  let forThread = false;
  for (const e of entries) {
    if (e.kind === "you") {
      // After /clear the first message is yours.
      if (e.n === 0 && isOpening(e.text)) continue;
      forThread = false;
      if (checkedCommand(e.text) !== null) continue;
      // Asked before it answered you, what it says next may be to you.
      if (threadQuestion(e.text)) forThread = out[out.length - 1]?.kind !== "you";
      else {
        const words = splitHeld(e.text.trim()).words.trim();
        if (words) out.push({ ...e, text: words });
      }
    } else if (e.kind === "claude") {
      const text = forThread || isVerdict(e.text) ? "" : withoutActions(e.text);
      if (!text) continue;
      const last = out[out.length - 1];
      if (last?.kind === "claude" && asked(last.text) && !asked(text)) continue;
      out.push(text === e.text ? e : { ...e, text });
    }
  }
  return out;
}

export type Open = { entry: number; quote: string; asks: Ask[] };

/** The decisions of earlier replies still open: not put away, nor stale. */
export function standingIn(open: readonly Open[], talk: readonly Said[], away: ReadonlySet<number>, now = Date.now()): Open[] {
  const at = new Map(talk.map((e) => [e.n, e.at]));
  return open.filter((o) => !away.has(o.entry) && now / 1000 - (at.get(o.entry) ?? 0) < STALE_S);
}

/** How many decisions and questions in the chat wait on you. */
export function openCount(entries: readonly Said[], away: ReadonlySet<number>, now = Date.now()): number {
  const talk = talkOf(entries);
  const last = talk[talk.length - 1];
  const latest = last?.kind === "claude" ? last : null;
  const earlier = standingIn(openDecisions(talk, latest?.n ?? -1, true), talk, away, now);
  const spoke = talk.map((e) => e.kind).lastIndexOf("you");
  const inWords = talk.slice(spoke + 1).reduce((k, e) => k + splitAsks(e.text).asks.length, 0);
  return earlier.reduce((k, o) => k + o.asks.length, 0) + (latest ? choices(latest.text).length : 0) + inWords;
}

/** The chat's latest reply to you, as its log has it. */
export function replyIn<T extends Said>(entries: readonly T[]): T | null {
  const n = talkOf(entries).filter((e) => e.kind === "claude").pop()?.n;
  return entries.find((e) => e.n === n) ?? null;
}

const about = (quote: string) => `About your reply that starts "${quote}": `;

/** What a draft answers an earlier reply with. */
export const answersFor = (draft: string, quote: string): Record<number, string> =>
  Object.assign({}, ...draft.split("\n").filter((l) => l.startsWith(about(quote))).map((l) => answersSaid(l.slice(about(quote).length))));

/** The draft with decision `n` of an earlier reply answered `letter`, or not
 *  any more when it was: one line for each, so a change of mind replaces it. */
export function answerFor(draft: string, quote: string, n: number, letter: string): string {
  const picks = answersFor(draft, quote);
  const next = { ...picks, [n]: picks[n] === letter ? "" : letter };
  const rest = draft.split("\n").filter((l) => !l.startsWith(about(quote)));
  while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
  const lines = Object.entries(next).filter(([, l]) => l).map(([k, l]) => about(quote) + answerText({ [k]: l }, ""));
  return [...rest, ...lines].join("\n");
}

/** What you sent, until the log has it: your words, the last entry when they
 *  went, and when (ms). */
export interface OnItsWay {
  text: string;
  after: number;
  at: number;
}

/** The log keeps this much of a long message (transcript.rs MAX_PROMPT). */
const CLIPPED = 7_000;

/** What you sent that isn't in the log. By its words and its place in the
 *  log, or in a session that started over, its time. */
export function notLanded(sent: readonly OnItsWay[], entries: readonly Said[] | undefined): OnItsWay[] {
  const same = (words: string, text: string) => words === text || (words.length >= CLIPPED && text.startsWith(words.slice(0, CLIPPED)));
  const mine = (entries ?? []).filter((e) => e.kind === "you").map((e) => ({ ...e, words: splitHeld(e.text.trim()).words.trim() }));
  return sent.filter((m) => !mine.some((e) => (e.n > m.after || e.at * 1000 >= m.at - 5_000) && same(e.words, m.text)));
}
