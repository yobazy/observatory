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
export const typedOn = (was: KeptReply, text: string, on: number | null): KeptReply => ({ text, on: was.text.trim() ? was.on : on });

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

/** A thread's status can move before its terminal has drawn the question it
 *  moved for, so a screen read this soon after may still be the last one's. */
export const DRAW_MS = 1_000;
/** A screen that still says the same after this long is taken as it is. */
export const SAME_MS = 5_000;
/** A stop this old was drawn long since: a card opened late isn't held. */
const OLD_MS = 10_000;

/** What a screen says, less its clocks and counters. */
const gist = (lines: string[]) => lines.join("\n").replace(/\d+/g, "#").trim();

/** Which question one thread's screen shows, by what the screen says and not
 *  only by when the thread stopped. `asks` before a read, `saw` after it. */
export class ShownQuestion {
  /** The one on show; null while that isn't known. */
  on: number | null = null;
  private next: number | null = null;
  private since = 0;
  /** What the screen said for the question on show. */
  private said: string | null = null;
  /** Taken as shown though the screen hadn't changed. */
  private unsure = false;

  /** The thread's latest stop, as a read begins at `now`. */
  asks(next: number, now: number) {
    if (next === this.next) return;
    this.next = next;
    this.since = now - next > OLD_MS ? next : now;
    this.unsure = false;
  }

  /** Still waiting for the latest to be drawn: worth reading again soon. */
  get pending() {
    return this.on !== this.next;
  }

  /** What the read begun at `began` found. True when the question changed
   *  under a stop already taken as shown: words begun for it are old. */
  saw(lines: string[], began: number): boolean {
    const says = gist(lines);
    const same = says === this.said;
    if (this.pending) {
      const waited = began - this.since;
      if (waited < (same ? SAME_MS : DRAW_MS)) return false;
      this.on = this.next;
      this.unsure = same && waited <= OLD_MS;
    } else if (this.unsure && !same) {
      this.unsure = false;
      this.said = says;
      return true;
    }
    this.said = says;
    return false;
  }
}

const shownBy = new Map<string, ShownQuestion>();

/** The one kept for `key`, across the box going and coming back. */
export function shownFor(key: string): ShownQuestion {
  let s = shownBy.get(key);
  if (!s) shownBy.set(key, (s = new ShownQuestion()));
  return s;
}
