// What you asked the assistant while its machine couldn't be reached: kept
// here, over a restart too, and sent once when it's back (heldAsksSend.ts).
// Never an answer ("1 A", "yes"): by then it could be to something else
// (cornerPet.ts keeps those out). Pure but for where it's kept.

export interface Held {
  id: string;
  text: string;
  /** When you wrote it, in ms. */
  at: number;
  /** Being sent: by which window, and since when. */
  going?: { by: string; at: number };
  /** Why it didn't go: it waits for you to send it. */
  failed?: string;
}

/** After this long what you meant may have passed: it asks first. */
const FRESH_MS = 12 * 60 * 60_000;
/** A send this old that never came back was cut off. */
const GOING_MS = 60_000;
/** Written this long before it goes, it says when. */
const DATED_MS = 10 * 60_000;
/** This many wait at most: more would arrive as a flood. */
export const MOST_HELD = 5;

export type HeldState = "waits" | "going" | "unsure" | "failed" | "old";

/** `by` is this window. A send another window or an earlier run began and
 *  didn't finish may have gone, so it's never repeated by itself. */
export function heldState(h: Held, by: string, now: number): HeldState {
  if (h.going) return h.going.by === by || now - h.going.at < GOING_MS ? "going" : "unsure";
  if (h.failed) return "failed";
  return now - h.at > FRESH_MS ? "old" : "waits";
}

/** The next one to send by itself, in the order you wrote them: one at a time,
 *  and past those that wait for you to say. */
export function nextHeld(list: readonly Held[], by: string, now: number): Held | null {
  for (const h of list) {
    const s = heldState(h, by, now);
    if (s === "waits") return h;
    if (s === "going") return null;
  }
  return null;
}

/** What the assistant is told: "tonight" needs the day it was said. */
export const heldText = (h: Held, now: number): string =>
  now - h.at < DATED_MS ? h.text : `Written ${new Date(h.at).toLocaleString([], { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}, while you couldn't be reached:\n\n${h.text}`;

export function readHeld(raw: string | null): Held[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return (Array.isArray(list) ? (list as Held[]) : []).filter((h) => h && typeof h.id === "string" && typeof h.text === "string" && typeof h.at === "number");
  } catch {
    return [];
  }
}
