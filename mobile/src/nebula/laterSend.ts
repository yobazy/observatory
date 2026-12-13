// An answer that goes in a moment unless undone (Decisions round 1): "Send
// its picks", or a swipe right, shows the picks on the card with Undo, and
// only then hands them to the outbox (S84), which takes it from there. One
// per decision; it goes at most once, and never after Undo. Kept outside
// the card, so scrolling it off screen doesn't lose it. Free of React
// Native, so its tests run under Node with a fake clock. Round 2: Undo (or
// putting the card away) runs what puts the card back as it was. Round 3:
// the app going to the background pauses what's held (Undo is still yours
// when you come back, with at least BACK_MS left) rather than sending it;
// what's held then is kept (`keeps()`), so if the app is closed meanwhile
// the card comes back with its picks on it, Not sent, never a silent loss.
import { useMemo, useSyncExternalStore } from "react";

/** How long Undo is offered before it goes. */
export const UNDO_MS = 4_000;
/** With a screen reader on: long enough to hear it and find Undo. */
export const UNDO_READER_MS = 10_000;
/** The least a paused answer has left when the app comes back. */
export const BACK_MS = 2_000;

export interface Later {
  /** What it'll send, as the card says it ("1 B · 2 A"). */
  label: string;
  /** When it goes. */
  at: number;
}

/** What a held answer puts on its card, kept while the app is away: the
 *  thread (`hostId/agentId`), the reply and the picks. */
export interface Keep {
  id: string;
  key: string;
  n: number;
  picks: Record<number, string>;
}

interface Held extends Later {
  /** Null while paused (the app in the background), with `left` to go. */
  timer: ReturnType<typeof setTimeout> | null;
  left?: number;
  go: () => void;
  undone?: () => void;
  keep?: Omit<Keep, "id">;
}

const held = new Map<string, Held>();
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** Send `go` for decision `id` after `ms`, unless undone (then `undone`
 *  runs). False when one is already waiting for it: a second tap or swipe
 *  doesn't make a second. */
export function sendLater(id: string, label: string, go: () => void, ms = UNDO_MS, now = Date.now(), undone?: () => void, keep?: Omit<Keep, "id">): boolean {
  if (held.has(id)) return false;
  const timer = setTimeout(() => fire(id), ms);
  held.set(id, { label, at: now + ms, timer, go, undone, keep });
  unsent.delete(id);
  changed();
  return true;
}

const stop = (h: Held) => h.timer !== null && clearTimeout(h.timer);

function fire(id: string) {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  stop(h);
  changed();
  h.go();
}

/** Undo: it doesn't go. False when there was nothing left to undo. */
export function undoLater(id: string): boolean {
  const h = held.get(id);
  if (!h) return false;
  stop(h);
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
  stop(h);
  held.delete(id);
  changed();
}

/** The app went to the background: nothing held goes while it's away,
 *  where iOS may suspend it mid-countdown. */
export function pauseAll(now = Date.now()) {
  for (const h of held.values()) {
    if (h.timer === null) continue;
    clearTimeout(h.timer);
    h.timer = null;
    h.left = Math.max(0, h.at - now);
  }
}

/** The app is back: what was paused counts down again, with at least
 *  BACK_MS left so Undo is there to see. */
export function resumeAll(now = Date.now()) {
  let any = false;
  for (const [id, h] of held) {
    if (h.timer !== null) continue;
    const ms = Math.max(h.left ?? 0, BACK_MS);
    h.at = now + ms;
    h.left = undefined;
    h.timer = setTimeout(() => fire(id), ms);
    any = true;
  }
  if (any) changed();
}

/** What's held, as its cards show it: kept while the app is away. */
export const keeps = (): Keep[] => [...held].flatMap(([id, h]) => (h.keep ? [{ id, ...h.keep }] : []));

/** Answers that were held when the app was closed, and so never went:
 *  their cards say so until they're answered (Decisions round 3). */
const unsent = new Set<string>();

export function markUnsent(ids: readonly string[]) {
  for (const id of ids) unsent.add(id);
  if (ids.length) changed();
}

export const wasUnsent = (id: string) => unsent.has(id);

export const useUnsent = (id: string) => useSyncExternalStore(listen, () => unsent.has(id), () => unsent.has(id));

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
