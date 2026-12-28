// Where you were reading each thread in the Read view, so switching away
// and back lands you there: the entry at the top of the view and how far
// into it. A thread you were following at its end has no bookmark, and
// opens at the end. Kept in memory and in localStorage, for the last
// READING_KEPT threads. Free of the app, so its tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/viewport/navigation/use-native-chat-reading-position.ts

export interface ReadingAt {
  /** The entry whose row reaches past the top of the view. */
  n: number;
  /** How far the view's top is into that row, in pixels (below its top). */
  offset: number;
}

/** The place a jump took you from, for "Back to my place", and the newest
 *  entry there was then. */
export interface Left extends ReadingAt {
  last: number;
}

/** The place to go back to as a jump takes you from `at`. The one kept
 *  stays through one jump after another, and while you read what came in
 *  since; once you've `moved` by hand and read elsewhere, that's your place. */
export function placeLeft(kept: Left | null, at: ReadingAt, last: number, moved: boolean): Left {
  return kept && (!moved || at.n > kept.last) ? kept : { ...at, last };
}

export const READING_KEPT = 50;
const KEY = "observatory.readingAt";

/** `all` with `thread`'s bookmark set (or gone, for null), newest last and
 *  at most `cap` of them. */
export function keepReading(all: [string, ReadingAt][], thread: string, at: ReadingAt | null, cap = READING_KEPT): [string, ReadingAt][] {
  const rest = all.filter(([k]) => k !== thread);
  if (at) rest.push([thread, at]);
  return rest.slice(Math.max(0, rest.length - cap));
}

/** Bookmarks as stored, keeping only well-formed ones. */
export function parseReading(raw: string | null): [string, ReadingAt][] {
  try {
    const v = JSON.parse(raw ?? "[]");
    if (!Array.isArray(v)) return [];
    return v.filter(
      (x): x is [string, ReadingAt] =>
        Array.isArray(x) && typeof x[0] === "string" && typeof x[1]?.n === "number" && typeof x[1]?.offset === "number" && Number.isFinite(x[1].offset),
    );
  } catch {
    return [];
  }
}

let kept: [string, ReadingAt][] | null = null;
const store = () => (typeof localStorage === "undefined" ? null : localStorage);

function all(): [string, ReadingAt][] {
  if (!kept) {
    try {
      kept = parseReading(store()?.getItem(KEY) ?? null);
    } catch {
      kept = [];
    }
  }
  return kept;
}

/** Where you were in `thread`, or null to open at the end. */
export function readingAt(thread: string): ReadingAt | null {
  return all().find(([k]) => k === thread)?.[1] ?? null;
}

export function setReadingAt(thread: string, at: ReadingAt | null) {
  const was = readingAt(thread);
  if (was === at || (was && at && was.n === at.n && was.offset === at.offset)) return;
  kept = keepReading(all(), thread, at && { n: at.n, offset: Math.round(at.offset) });
  try {
    store()?.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Without storage it holds for as long as the app runs.
  }
}
