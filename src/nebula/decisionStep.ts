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

/** How long after the open card changes by itself its answer keys wait. */
export const SETTLE_MS = 1_000;

/** Which card is open while the list changes under it. The one on screen
 *  keeps its place, moved to or not, so a key never answers a thread that
 *  slid in where another was; a newer reply or prompt from its thread is
 *  still its card. Only once it has left does another take its place. */
export class OpenCard {
  private key: string | null = null;
  private at = 0;

  /** When another card took its place without you, ms. */
  private slid = -Infinity;
  /** The card you answered, whose leaving is your own doing. */
  private mine: string | null = null;

  /** Where it stands in the list as it is now; `open` as in stepIn. */
  in(keys: readonly string[], open = keys.length, now = Date.now()): Step {
    const held = this.key;
    const want = held === null || keys.includes(held) ? held : (keys.find((k) => threadOf(k) === threadOf(held)) ?? held);
    const step = stepIn(keys, want, this.at, open);
    if (held !== null && step.key !== held && held !== this.mine) this.slid = now;
    this.key = step.key;
    this.at = Math.max(step.at, 0);
    return step;
  }

  goTo(key: string) {
    if (key === this.key) return;
    this.key = key;
    this.slid = -Infinity;
  }

  /** You answered it: the next card coming up is no surprise. */
  answered(key: string) {
    this.mine = key;
  }

  /** Whether the open card has been up long enough to be the one a key was
   *  meant for: not just after it changed by itself. */
  settled(now = Date.now()): boolean {
    return now - this.slid >= SETTLE_MS;
  }

  /** Put off with Later: on to the one that takes its place. */
  letGo() {
    this.key = null;
  }
}

/** A pause in typing this long, and the next key is meant for the page. */
export const PAUSE_MS = 1_500;

/** Keeps words typed in a text box from acting as card keys once the box
 *  goes from under them: its card left, or its thread put up something
 *  else. The keys count again after a pause, or once you do something else. */
export class TypingGuard {
  private until = -Infinity;

  /** The box you were typing in went, without you leaving it. */
  lost(now = Date.now()) {
    this.until = now + PAUSE_MS;
  }

  /** You left it yourself: Esc, a click, sending. */
  left() {
    this.until = -Infinity;
  }

  /** Whether a key pressed now is still the typing; each one that is waits
   *  for the pause again. */
  takes(now = Date.now()): boolean {
    if (now >= this.until) return false;
    this.until = now + PAUSE_MS;
    return true;
  }
}

/** The list with the card you're typing in back at its place `at`, when it
 *  left by itself. A newer card of its thread's takes over instead, so the
 *  words go on in that one's box. */
export function withHeld<T>(list: readonly T[], held: { card: T; at: number } | null, keyOf: (card: T) => string, sameBox: (a: T, b: T) => boolean): { list: T[]; held: boolean } {
  if (!held || list.some((c) => keyOf(c) === keyOf(held.card) || sameBox(c, held.card))) return { list: [...list], held: false };
  const out = [...list];
  out.splice(Math.min(held.at, out.length), 0, held.card);
  return { list: out, held: true };
}

/** "3 of 9". */
export const stepLabel = (s: Step) => `${s.at + 1} of ${s.of}`;

/** The header's count: "11 waiting on you · 3 in their terminal · 1 for later". */
export const waitingLine = (all: number, terminal: number, later: number) =>
  [`${all} waiting on you`, terminal && `${terminal} in ${terminal === 1 ? "its" : "their"} terminal`, later && `${later} for later`].filter(Boolean).join(" · ");
