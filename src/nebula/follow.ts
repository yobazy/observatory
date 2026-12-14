// Whether the Read view follows the end of the thread, as a pure function of
// what happened: only the reader leaves the end. Content growing, a fold
// opening, a picture loading or the app's own scrolls never count as leaving;
// an upward scroll the reader made, with the content and the view the same
// size as before, does. Input says so earlier still: a wheel up, PageUp, a
// press on the scrollbar. Kept free of the app so its tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/viewport/scroll/native-chat-autoscroll.ts
// and src/renderer/src/lib/list-interaction/virtualized-scrolling/programmatic-scroll-marks.ts

export interface Geometry {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/** Past this far from the bottom, "Jump to latest" shows. */
export const JUMP_PX = 48;
/** Within this of the bottom, following takes up again (rounding noise). */
export const REARM_PX = 4;

export function geometryOf(el: Geometry): Geometry {
  return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
}

export function fromEnd(g: Geometry): number {
  return Math.max(0, g.scrollHeight - g.clientHeight - g.scrollTop);
}

export function nearEnd(g: Geometry, px = JUMP_PX): boolean {
  return fromEnd(g) <= px;
}

/** "Jump to latest" is for a reader who left the end with more below. */
export function showsJump(following: boolean, g: Geometry): boolean {
  return !following && fromEnd(g) > JUMP_PX;
}

export interface FollowIntent {
  following: boolean;
  /** The scroll landed where the app said it would (a pin, a restore). */
  programmatic: boolean;
  /** The reader is holding the scroll (scrollbar or finger down). */
  held?: boolean;
  geometry: Geometry;
  /** At the scroll before this one, if any. */
  previous: Geometry | null;
  /** How far from the end the scroll before this one was. */
  previousFromEnd: number;
}

/** Following after a scroll event. A follower leaves only on an upward
 *  scroll of theirs with the content and view unchanged (layout growth isn't
 *  leaving), or any upward move while holding the scrollbar or the page; a
 *  reader who left takes it up again closing on the end, within REARM_PX. */
export function nextFollowing(i: FollowIntent): boolean {
  if (i.programmatic) return i.following;
  const { previous, geometry: g } = i;
  if (i.following) {
    if (!previous || g.scrollTop >= previous.scrollTop || nearEnd(g, REARM_PX)) return true;
    if (i.held) return false;
    return previous.scrollHeight !== g.scrollHeight || previous.clientHeight !== g.clientHeight;
  }
  if (fromEnd(g) > i.previousFromEnd) return false;
  return nearEnd(g, REARM_PX);
}

/** Something the reader did that can move the thread, reduced to what
 *  decides following. */
export type Gesture =
  | { kind: "wheel"; deltaY: number; zoom?: boolean }
  | { kind: "touch-drag" }
  | { kind: "scrollbar-press" }
  | { kind: "key"; key: string; shift?: boolean };

const UP_KEYS = new Set(["PageUp", "Home", "ArrowUp"]);
const DOWN_KEYS = new Set(["PageDown", "End", "ArrowDown"]);
export const SCROLL_KEYS = new Set([...UP_KEYS, ...DOWN_KEYS, " "]);

/** Chords belong to the app (⌘↑ goes between your messages); Shift+Space
 *  is the one modified page key. */
export function modifiedScrollKey(e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): boolean {
  return e.altKey || e.ctrlKey || e.metaKey || (e.shiftKey && e.key !== " ");
}

/** Which way a gesture scrolls: -1 up, 1 down, 0 neither or not yet. */
export function gestureDirection(g: Gesture): -1 | 0 | 1 {
  if (g.kind === "wheel") return g.zoom || g.deltaY === 0 ? 0 : g.deltaY < 0 ? -1 : 1;
  if (g.kind === "key") {
    if (g.key === " ") return g.shift ? -1 : 1;
    return UP_KEYS.has(g.key) ? -1 : DOWN_KEYS.has(g.key) ? 1 : 0;
  }
  return 0;
}

/** Whether a gesture leaves the end before its scroll event arrives: up,
 *  with something above to go to. A press or a drag has no direction yet,
 *  so it leaves only a view already away from the end. */
export function gestureLeavesEnd(g: Gesture, at: Geometry): boolean {
  const above = at.scrollTop > 0;
  const away = !nearEnd(at, REARM_PX);
  if (g.kind === "wheel") return gestureDirection(g) < 0 && above;
  if (g.kind === "key") {
    const d = gestureDirection(g);
    return d < 0 ? above : d > 0 && away;
  }
  return away;
}

const MARK_EPSILON = 2;
const MAX_MARKS = 16;

/** Where the app's own scroll writes will land, so their scroll events
 *  read as the app's and not the reader's. Marks are bounded, not timed: a
 *  late event under load still matches. */
export function scrollMarks() {
  const pending: number[] = [];
  const matches = (target: number, top: number, max: number) =>
    Math.abs(top - target) <= MARK_EPSILON || (target > max + MARK_EPSILON && top >= max - MARK_EPSILON);
  return {
    mark(top: number) {
      pending.push(top);
      if (pending.length > MAX_MARKS) pending.shift();
    },
    /** Whether a scroll that landed at `top` (of at most `max`) was the
     *  app's; it and the marks before it are used up. */
    consume(top: number, max: number): boolean {
      const i = pending.findIndex((t) => matches(t, top, max));
      if (i >= 0) pending.splice(0, i + 1);
      return i >= 0;
    },
    clear() {
      pending.length = 0;
    },
  };
}
