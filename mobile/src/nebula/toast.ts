// A short line at the bottom that goes by itself: "Archived agent-2". S82:
// `sent()` is the green "✓ Sent 1 A · 2 B" a reply leaves for a moment, here
// rather than on the reply box, which gives way to the next one as it goes.
// One may carry an action ("Started agent-3 · Open"), tapped on the toast.
// Round 3: one with an action stays at least ACTION_MS (three times that
// with a screen reader on), and a plain one that comes over it doesn't drop
// it: it comes back after, for the time it had left. One whose action is the
// only way back to something (`keep`, a failed Start's Edit) comes back after
// another with an action too.
import { useSyncExternalStore } from "react";

export interface ToastAction {
  label: string;
  run(): void;
  /** Losing it loses something: it waits out whatever comes over it. */
  keep?: boolean;
}

interface Shown {
  text: string;
  id: number;
  ok?: boolean;
  action?: ToastAction;
}

/** The least an action toast stays, to read it and reach it. */
export const ACTION_MS = 10_000;
/** An action toast's stay with a screen reader on, as a multiple. */
const READER_TIMES = 3;
/** The least an action toast has when it comes back. */
const BACK_MS = 4_000;

let current: Shown | null = null;
/** Action toasts others came over, the last covered last, and the time each had left. */
let held: { t: Shown; left: number }[] = [];
let endsAt = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let n = 0;
let reader = false;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

/** Whether a screen reader is on (Toast.tsx follows AccessibilityInfo). */
export function setScreenReader(on: boolean) {
  reader = on;
}

export const screenReaderOn = () => reader;

let speaker: ((words: string) => void) | null = null;

/** Where spoken announcements go (Toast.tsx: VoiceOver's, on iOS). */
export function setSpeaker(f: ((words: string) => void) | null) {
  speaker = f;
}

/** What says words to VoiceOver: queued after what it's saying (the control
 *  just tapped, read back as the tap lands), not cutting it off, where
 *  React Native has the option; else as it always did (final review). */
export interface Announcer {
  announceForAccessibility(words: string): void;
  announceForAccessibilityWithOptions?(words: string, options: { queue?: boolean }): void;
}

export const queuedSpeaker = (a: Announcer) => (words: string) =>
  a.announceForAccessibilityWithOptions ? a.announceForAccessibilityWithOptions(words, { queue: true }) : a.announceForAccessibility(words);

/** Say this to a screen reader, when one is on: for what starts without
 *  moving its focus (an answer held with Undo, Decisions round 3). */
export function announce(words: string) {
  if (reader) speaker?.(words);
}

function show(t: Shown | null, ms = 0) {
  if (timer) clearTimeout(timer);
  timer = null;
  current = t;
  if (t) {
    endsAt = Date.now() + ms;
    timer = setTimeout(() => {
      const back = held.pop();
      show(back?.t ?? null, back?.left);
    }, ms);
  }
  changed();
}

/** A reply went: "✓ Sent 2 B · 3 A", briefly. */
export const sent = (what: string) => toast(`✓ ${what}`, 1_400, true);

/** Long enough to read: a few words, or a sentence that says what went wrong. */
export const readMs = (text: string) => Math.min(7_000, Math.max(2_400, 1_000 + text.length * 55));

export function toast(text: string, ms = readMs(text), ok?: boolean, action?: ToastAction) {
  const t: Shown = { text, id: ++n, ok, action };
  if (current?.action) held.push({ t: current, left: Math.max(endsAt - Date.now(), BACK_MS) });
  if (!action) return show(t, ms);
  held = held.filter((h) => h.t.action?.keep);
  show(t, Math.max(ms, ACTION_MS) * (reader ? READER_TIMES : 1));
}

/** What VoiceOver says for a toast, with its action named: "Didn't start
 *  in garden: no answer in 8 s. Edit". */
export const spoken = (t: { text: string; action?: ToastAction }) => (t.action ? `${t.text}. ${t.action.label}` : t.text);

/** Put the toast away now (its action was tapped). */
export function dismissToast() {
  if (!current) return;
  const back = held.pop();
  show(back?.t ?? null, back?.left);
}

/** Put away the toast saying `text`, on screen or waiting under another. */
export function dropToast(text: string) {
  held = held.filter((h) => h.t.text !== text);
  if (current?.text === text) dismissToast();
}

export const useToast = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => current,
    () => current,
  );
