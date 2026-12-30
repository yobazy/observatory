// "Compare these two": which two, and why. What you picked on the board comes
// first, then the newest in the chat. With more than two it could be, it asks
// rather than guess. Pure, so its tests run under Node.
import { relativeTime } from "./age.ts";
import { withoutAdded } from "./addedLines.ts";
import { keyOn, keysOf, type Board } from "./openBoard.ts";
import type { Work } from "./fluidWork";

/** One thing that can be put beside another. */
export interface Candidate {
  /** What it's called on the board, once it's there. */
  key: string;
  work: Work;
  /** Where it already lies: itself, or the sheet of pictures it's in. */
  on?: string;
}
export type Which =
  | { pair: [Candidate, Candidate]; why: [string, string] }
  | { ask: Candidate[]; start: string[]; say: string }
  | { none: string };

const ASKED = /^(?:(?:please|let'?s|can you|could you|now) )*compare (?:them|both|(?:(?:these|those|the|my) )?(?:(?:last|latest|newest) )?(?:two|2)(?: [\p{L}]+)?)(?: (?:side by side|on the board|please))*[.!?\s]*$/iu;
/** Whether a message asks for just this, and not for something more. */
export const asksToCompare = (text: string) => ASKED.test(withoutAdded(text).trim());

/** Each picture of a reply on its own; anything else as it is. */
export function singles(w: Work): Work[] {
  if (w.kind !== "picture" || w.paths!.length < 2) return [w];
  return w.paths!.map((path, i) => ({ ...w, id: w.id + "-" + i, paths: [path], captions: [w.captions?.[i] ?? ""], title: w.captions?.[i] || path.split("/").pop() || "Picture" }));
}
/** The chat's work, with the pictures you've put on the board on their own. */
export const withSingles = (works: Work[], board: Board, uid: string) =>
  [...works, ...works.flatMap((w) => (singles(w).length > 1 ? singles(w).filter((s) => keyOn(board, s, uid)) : []))];

export const canCompare = (w: Work) => ["picture", "movie", "site", "block", "plan", "changes"].includes(w.kind);

/** The pictures and sites of a chat, the newest reply's first. */
export function candidates(works: Work[], board: Board, uid: string): Candidate[] {
  const seen = new Set<string>();
  return works
    .filter((w) => w.source && (w.kind === "picture" || w.kind === "site"))
    .flatMap((w) => singles(w).map((s) => ({ key: keysOf(s, uid)[0], work: s, on: keyOn(board, s, uid) ?? keyOn(board, w, uid) })))
    .filter((c) => !seen.has(c.key) && !!seen.add(c.key))
    .sort((a, b) => b.work.source!.n - a.work.source!.n);
}

const noun = (w: Work) => (w.kind === "picture" ? "picture" : w.kind === "site" ? "site" : "piece");
function when(w: Work, now: number) {
  const ago = w.source?.at ? relativeTime(w.source.at * 1000, now) : "";
  return !ago ? "" : ago === "now" ? ", just now" : `, ${ago} ago`;
}
const PICKED = "You picked this";

/** `picked`: what you chose on the board, in that order. */
export function which(all: Candidate[], picked: Candidate[], now = Date.now()): Which {
  if (picked.length === 2) return { pair: [picked[0], picked[1]], why: [PICKED, PICKED] };
  if (picked.length > 2) return { ask: picked, start: [], say: `You picked ${picked.length} things. Which two?` };
  const chosen = picked[0];
  const rest = all.filter((c) => c.key !== chosen?.key && (!chosen || c.on !== chosen.key));
  const newest = rest.filter((c) => c.work.source!.n === rest[0].work.source!.n);
  const latest = (c: Candidate) => `Newest ${noun(c.work)} in this chat${when(c.work, now)}`;
  if (chosen) {
    if (!newest.length) return { none: "There's nothing else in this chat to compare it with. Pick a second thing on the board." };
    if (newest.length === 1) return { pair: [chosen, newest[0]], why: [PICKED, latest(newest[0])] };
    return { ask: [chosen, ...newest], start: [chosen.key], say: "You picked one. Which is the other?" };
  }
  if (rest.length < 2) return { none: rest.length ? "There's only one picture or site in this chat. Pick two things on the board with Compare." : "This chat has no pictures or sites yet. Pick two things on the board with Compare." };
  if (newest.length > 2) return { ask: newest, start: [], say: `The last reply had ${newest.length}. Which two do you mean?` };
  if (newest.length === 2) return { pair: [newest[0], newest[1]], why: [0, 1].map((i) => `From the newest reply${when(newest[i].work, now)}`) as [string, string] };
  // Older first, as they were made: A, then B.
  const before = rest.filter((c) => c.work.source!.n === rest[1].work.source!.n);
  if (before.length > 1) return { ask: [newest[0], ...before], start: [newest[0].key], say: `The newest is clear, but the reply before it had ${before.length}. Which is the other?` };
  return { pair: [before[0], newest[0]], why: [`The ${noun(before[0].work)} before it${when(before[0].work, now)}`, latest(newest[0])] };
}
