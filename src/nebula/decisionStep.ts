// Where the open card stands in Decisions (Inbox.tsx), for its "3 of 9 ‹ ›"
// and for j/k. Pure: it takes the cards' keys in the order the list shows
// them, so grouping or filtering the list changes what it steps through, not
// how.

export interface Step {
  /** The card that's open; null with nothing in the list. */
  key: string | null;
  /** Its place, from 0; -1 with nothing in the list. */
  at: number;
  of: number;
  /** The cards ‹ and › go to; null at the ends. */
  prev: string | null;
  next: string | null;
}

/** The open card: `want`, the one you moved to, while it's in the list.
 *  Once it's gone (sent, put off), the one that took its place at `was`,
 *  or the last when it was the last. */
export function stepIn(keys: readonly string[], want: string | null, was: number): Step {
  const found = want === null ? -1 : keys.indexOf(want);
  const at = found >= 0 ? found : keys.length ? Math.min(Math.max(was, 0), keys.length - 1) : -1;
  return {
    key: at >= 0 ? keys[at] : null,
    at,
    of: keys.length,
    prev: at > 0 ? keys[at - 1] : null,
    next: at >= 0 && at < keys.length - 1 ? keys[at + 1] : null,
  };
}

/** "3 of 9". */
export const stepLabel = (s: Step) => `${s.at + 1} of ${s.of}`;
