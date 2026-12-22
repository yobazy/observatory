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
 *  or the last when it was the last. The first `open` cards aren't put off:
 *  one of those takes its place while there is one, since a card put off
 *  with Later only comes up again when you go to it. */
export function stepIn(keys: readonly string[], want: string | null, was: number, open = keys.length): Step {
  const found = want === null ? -1 : keys.indexOf(want);
  const at = found >= 0 ? found : keys.length ? Math.min(Math.max(was, 0), (open || keys.length) - 1) : -1;
  return {
    key: at >= 0 ? keys[at] : null,
    at,
    of: keys.length,
    prev: at > 0 ? keys[at - 1] : null,
    next: at >= 0 && at < keys.length - 1 ? keys[at + 1] : null,
  };
}

/** The thread a card is from: its key is the thread's id, then its reply's
 *  number or its prompt's time (keyOf, InboxRail.tsx). */
const threadOf = (key: string) => (key.includes(":") ? key.slice(0, key.lastIndexOf(":")) : key);

/** Which card is open while the list changes under it. The one on screen
 *  keeps its place, moved to or not, so a key never answers a thread that
 *  slid in where another was; a newer reply or prompt from its thread is
 *  still its card. Only once it has left does another take its place. */
export class OpenCard {
  private key: string | null = null;
  private at = 0;

  /** Where it stands in the list as it is now; `open` as in stepIn. */
  in(keys: readonly string[], open = keys.length): Step {
    const held = this.key;
    const want = held === null || keys.includes(held) ? held : (keys.find((k) => threadOf(k) === threadOf(held)) ?? held);
    const step = stepIn(keys, want, this.at, open);
    this.key = step.key;
    this.at = Math.max(step.at, 0);
    return step;
  }

  goTo(key: string) {
    this.key = key;
  }

  /** Put off with Later: on to the one that takes its place. */
  letGo() {
    this.key = null;
  }
}

/** "3 of 9". */
export const stepLabel = (s: Step) => `${s.at + 1} of ${s.of}`;

/** The header's count: "11 waiting on you · 3 in their terminal · 1 for later". */
export const waitingLine = (all: number, terminal: number, later: number) =>
  [`${all} waiting on you`, terminal && `${terminal} in ${terminal === 1 ? "its" : "their"} terminal`, later && `${later} for later`].filter(Boolean).join(" · ");
