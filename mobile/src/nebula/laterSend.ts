// An answer that goes in a moment unless undone (Decisions round 1): "Send
// its picks", or a swipe right, shows the picks on the card with Undo, and
// only then hands them to the outbox (S84), which takes it from there. One
// per decision; it goes at most once, and never after Undo. Kept outside
// the card, so scrolling it off screen doesn't lose it. Free of React
// Native, so its tests run under Node with a fake clock. Round 2: Undo (or
// putting the card away) runs what puts the card back as it was, and the
// app going to the background sends what's held at once: you tapped Send,
// and the Undo window is a courtesy that iOS may not give the time for.
import { useMemo, useSyncExternalStore } from "react";

/** How long Undo is offered before it goes. */
export const UNDO_MS = 4_000;

export interface Later {
  /** What it'll send, as the card says it ("1 B · 2 A"). */
  label: string;
  /** When it goes. */
  at: number;
}

interface Held extends Later {
  timer: ReturnType<typeof setTimeout>;
  go: () => void;
  undone?: () => void;
}

const held = new Map<string, Held>();
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** Send `go` for decision `id` after `ms`, unless undone (then `undone`
 *  runs). False when one is already waiting for it: a second tap or swipe
 *  doesn't make a second. */
export function sendLater(id: string, label: string, go: () => void, ms = UNDO_MS, now = Date.now(), undone?: () => void): boolean {
  if (held.has(id)) return false;
  const timer = setTimeout(() => fire(id), ms);
  held.set(id, { label, at: now + ms, timer, go, undone });
  changed();
  return true;
}

function fire(id: string) {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  clearTimeout(h.timer);
  changed();
  h.go();
}

/** Undo: it doesn't go. False when there was nothing left to undo. */
export function undoLater(id: string): boolean {
  const h = held.get(id);
  if (!h) return false;
  clearTimeout(h.timer);
  held.delete(id);
  changed();
  h.undone?.();
  return true;
}

/** Let it go without sending or undoing: its answer went some other way
 *  (the reader's Send bar), so the card has nothing to put back. */
export function dropLater(id: string) {
  const h = held.get(id);
  if (!h) return;
  clearTimeout(h.timer);
  held.delete(id);
  changed();
}

/** Send everything held now, in the order it was held: the app is going to
 *  the background, where its timers may never fire. */
export function sendAllNow() {
  for (const id of [...held.keys()]) fire(id);
}

/** Send it now rather than wait out the undo. */
export const sendNow = (id: string) => fire(id);

export const laterOf = (id: string): Later | null => {
  const h = held.get(id);
  return h ? { label: h.label, at: h.at } : null;
};

const snapOf = (id: string) => {
  const h = held.get(id);
  return h ? `${h.label}\n${h.at}` : null;
};

const heldIds = () => [...held.keys()].join("\n");

/** The ids with an answer held, for a list that keeps those cards where they are. */
export function useHeldIds(): ReadonlySet<string> {
  const s = useSyncExternalStore(listen, heldIds, heldIds);
  return useMemo(() => new Set(s ? s.split("\n") : []), [s]);
}

/** The decision's waiting answer, for its card. */
export function useLater(id: string): Later | null {
  const s = useSyncExternalStore(listen, () => snapOf(id), () => snapOf(id));
  if (!s) return null;
  const [label, at] = s.split("\n");
  return { label, at: Number(at) };
}
