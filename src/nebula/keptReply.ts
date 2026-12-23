// A reply half written in a waiting thread's box (QuickAnswer.tsx), kept
// while you look elsewhere. Its thread can ask something else meanwhile, so
// the words remember which question they were begun for, and go to another
// only once you've been told: the reply cards' `draftStale`, for terminals.
import { SETTLE_MS } from "./decisionStep.ts";

export interface KeptReply {
  text: string;
  /** What it was begun for: when the thread stopped to ask. null once a menu
   *  has been up since, which can come and go within one stop. */
  on: number | null;
}

export const NO_REPLY: KeptReply = { text: "", on: null };

/** What's typed now: words added to old ones are still the old question's,
 *  until the box has been emptied. */
export const typedOn = (was: KeptReply, text: string, on: number): KeptReply => ({ text, on: was.text.trim() ? was.on : on });

/** Written for a question that isn't the one up now (`on`). */
export const replyStale = (r: KeptReply, on: number): boolean => !!r.text.trim() && r.on !== on;

/** The last time you were told your words are another question's: when, and
 *  which question was up. */
export interface Told {
  at: number;
  on: number | null;
}

export const UNTOLD: Told = { at: 0, on: null };

/** What Enter does with it: "ask" says whose words they are first, "wait" is
 *  the same Enter pressed twice, too soon to have read that. */
export function onEnter(r: KeptReply, on: number, told: Told, now: number): "send" | "ask" | "wait" | null {
  if (!r.text.trim()) return null;
  if (now - told.at < SETTLE_MS) return "wait";
  return replyStale(r, on) && told.on !== on ? "ask" : "send";
}

/** Back in the box after it couldn't go, ahead of anything typed since. */
export const putBack = (sent: KeptReply, since: KeptReply): KeptReply => (since.text ? { text: `${sent.text} ${since.text}`, on: sent.on } : sent);
