// What you asked the assistant while its machine couldn't be reached: it waits
// in the pet's box while the app is open, and is sent once when the machine is
// back (heldAsksSend.ts). Each says it was written before, so nothing takes it
// for an answer to what was asked since. Pure.

export interface Held {
  id: string;
  text: string;
  /** When you wrote it, in ms. */
  at: number;
  /** You wrote all of it there (ownWords.ts). */
  own?: boolean;
  going?: boolean;
  /** Why it didn't go: it waits for you to send it. */
  failed?: string;
}

/** After this long what you meant may have passed: it asks first. */
const FRESH_MS = 12 * 60 * 60_000;
/** This many wait at most: more would arrive as a flood. */
export const MOST_HELD = 5;

export type HeldState = "waits" | "going" | "failed" | "old";

export const heldState = (h: Held, now: number): HeldState => (h.going ? "going" : h.failed ? "failed" : now - h.at > FRESH_MS ? "old" : "waits");

/** The next one to send by itself, in the order you wrote them, past those
 *  that wait for you to say. */
export const nextHeld = (list: readonly Held[], now: number): Held | null => list.find((h) => heldState(h, now) === "waits") ?? null;

const SINCE = "while you couldn't be reached, so it isn't an answer to anything you've asked since:";

/** What the assistant is told: "tonight" needs the day it was said. */
export const heldText = (h: Held): string =>
  `Written ${new Date(h.at).toLocaleString([], { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}, ${SINCE}\n\n${h.text}`;

/** Whether `text` is one of those: it answers no card, whatever it says. */
export const wroteBefore = (text: string): boolean => /^\s*Written /.test(text) && text.split("\n\n", 1)[0].endsWith(SINCE);
