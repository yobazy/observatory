// An answer that goes in a moment unless undone (Decisions round 1): "Send
// its picks", or a swipe right, shows the picks on the card with Undo, and
// only then hands them to the outbox (S84), which takes it from there. One
// per decision; it goes at most once, and never after Undo. Kept outside
// the card, so scrolling it off screen doesn't lose it. Free of React
// Native, so its tests run under Node with a fake clock.
import { useSyncExternalStore } from "react";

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
}

const held = new Map<string, Held>();
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** Send `go` for decision `id` after `ms`, unless undone. False when one is
 *  already waiting for it: a second tap or swipe doesn't make a second. */
export function sendLater(id: string, label: string, go: () => void, ms = UNDO_MS, now = Date.now()): boolean {
  if (held.has(id)) return false;
  const timer = setTimeout(() => fire(id), ms);
  held.set(id, { label, at: now + ms, timer, go });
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
  return true;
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

/** The decision's waiting answer, for its card. */
export function useLater(id: string): Later | null {
  const s = useSyncExternalStore(listen, () => snapOf(id), () => snapOf(id));
  if (!s) return null;
  const [label, at] = s.split("\n");
  return { label, at: Number(at) };
}
