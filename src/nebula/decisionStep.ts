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

/** "3 of 9". */
export const stepLabel = (s: Step) => `${s.at + 1} of ${s.of}`;

/** The thread a card is from: its key is the thread's id, then its reply's
 *  number or its prompt's time (keyOf, InboxRail.tsx). */
const threadOf = (key: string) => key.slice(0, key.lastIndexOf(":"));

/** How long a card that came up by itself is shown before its keys count. */
export const SETTLE_MS = 1_000;
/** A key pressed before then waits for this long without one. */
const AGAIN_MS = 700;

/** Which card is open while the list changes under it, and whether a key
 *  pressed now was meant for it. The one on screen keeps its place, so a
 *  prompt that sorts above it never slides in under your finger; once it has
 *  gone, the next one's keys count after it has been up a moment, your own
 *  answer included: the second press of a double press is not an answer. */
export class OpenCard {
  private key: string | null = null;
  private at = 0;
  /** Keys before this aren't for the card, ms. */
  private until = -Infinity;
  /** You went to it, rather than it coming up by itself. */
  private chosen = false;
  /** The question its terminal shows, once read. */
  private ask: string | null = null;

  /** Where it stands in the list as it is now; `open` as in stepIn. */
  in(keys: readonly string[], now = Date.now(), open = keys.length): Step {
    const held = this.key;
    const want = held === null || keys.includes(held) ? held : (keys.find((k) => threadOf(k) === threadOf(held)) ?? held);
    const step = stepIn(keys, want, this.at, open);
    if (step.key !== held) {
      this.show(step.key, false);
      this.wait(now);
    }
    if (step.key !== null) this.at = step.at;
    return step;
  }

  /** You went to it: its keys count at once, unless `waitFrom` says the
   *  press that did it could be pressed again. */
  goTo(key: string, waitFrom?: number) {
    if (key === this.key) return;
    this.show(key, waitFrom === undefined);
    this.until = -Infinity;
    if (waitFrom !== undefined) this.wait(waitFrom);
  }

  /** Decisions opened again: on the card you left, new to your eyes. */
  back(now = Date.now()) {
    this.show(this.key, false);
    this.wait(now);
  }

  /** Put off with Later: on to the one that takes its place. */
  letGo() {
    this.key = null;
  }

  /** The question on it, each time its terminal is read: another one takes
   *  a press of its own, as another card does. */
  asks(ask: string, now = Date.now()) {
    if (ask === this.ask) return;
    if (this.ask !== null || !this.chosen) this.wait(now);
    this.ask = ask;
  }

  /** Whether a key pressed now came too soon to be meant for it. */
  takes(now = Date.now()): boolean {
    if (now >= this.until) return false;
    this.until = Math.max(this.until, now + AGAIN_MS);
    return true;
  }

  private show(key: string | null, chosen: boolean) {
    this.key = key;
    this.chosen = chosen;
    this.ask = null;
  }

  private wait(now: number) {
    this.until = Math.max(this.until, now + SETTLE_MS);
  }
}

/** A pause in typing this long, and the next key is meant for the page. */
export const PAUSE_MS = 1_500;

/** Whether a key the open card had no use for is someone typing, with no box
 *  to type in: a character that isn't one of the page's own keys. */
export const strayKey = (key: string): boolean => [...key].length === 1 && !/[1-9jkloer]/.test(key);

/** Keeps words typed in a text box from acting as keys once the box goes
 *  from under them: its card left, or its thread put up something else. */
export class TypingGuard {
  private until = -Infinity;

  /** The box you were in went, without you leaving it. */
  lost(now = Date.now()) {
    this.until = now + PAUSE_MS;
  }

  /** You left it yourself: Esc, Tab, a click elsewhere. */
  left() {
    this.until = -Infinity;
  }

  /** Whether a key pressed now is still the typing. */
  takes(now = Date.now()): boolean {
    if (now >= this.until) return false;
    this.until = now + PAUSE_MS;
    return true;
  }
}

/** A key took you off the page, to a thread and its terminal: what's typed on
 *  without a pause was still for the page ("ok 1" on a permission: `o` opens
 *  it, and the 1 would answer it there), so it goes nowhere. A click, or a
 *  pause, and the keys are the thread's; ⌘ shortcuts always work. `onLost` is
 *  called once, when there were any. */
export function dropTypedOn(on: EventTarget, onLost: () => void, now: () => number = Date.now) {
  const guard = new TypingGuard();
  guard.lost(now());
  let said = false;
  const off = () => {
    on.removeEventListener("keydown", onKey, true);
    on.removeEventListener("pointerdown", off, true);
  };
  const onKey = (ev: Event) => {
    const e = ev as KeyboardEvent;
    if (e.metaKey) return;
    if (!guard.takes(now())) return off();
    e.preventDefault();
    e.stopImmediatePropagation();
    if (said || e.repeat || ([...e.key].length !== 1 && e.key !== "Enter")) return;
    said = true;
    onLost();
  };
  on.addEventListener("keydown", onKey, true);
  on.addEventListener("pointerdown", off, true);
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

/** The header's count: "11 waiting on you · 3 in their terminal · 1 for later". */
export const waitingLine = (all: number, terminal: number, later: number) =>
  [`${all} waiting on you`, terminal && `${terminal} in ${terminal === 1 ? "its" : "their"} terminal`, later && `${later} for later`].filter(Boolean).join(" · ");
