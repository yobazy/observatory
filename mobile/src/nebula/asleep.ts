// A tab that isn't in front (another tab is, or a thread is over them all)
// doesn't listen to the store: it keeps what it showed, and catches up in
// one go as it comes back. Every machine's every event would otherwise be
// drawn by each tab opened so far, behind the one being scrolled.
import { createContext, useCallback, useContext, useRef, useSyncExternalStore } from "react";

export interface Gate {
  awake(): boolean;
  /** In front, or not. Waking tells whoever listens to look again. */
  set(awake: boolean): void;
  /** Hears `subscribe`'s store while awake, and the waking. */
  hear(subscribe: (fn: () => void) => () => void, fn: () => void): () => void;
  /** Hears it wake and fall asleep. */
  watch(fn: () => void): () => void;
}

export function makeGate(on = true): Gate {
  let awake = on;
  const waiting = new Set<() => void>();
  const watching = new Set<() => void>();
  return {
    awake: () => awake,
    set(next) {
      if (next === awake) return;
      awake = next;
      if (awake) for (const fn of [...waiting]) fn();
      for (const fn of [...watching]) fn();
    },
    hear(subscribe, fn) {
      const off = subscribe(() => awake && fn());
      waiting.add(fn);
      return () => {
        off();
        waiting.delete(fn);
      };
    },
    watch(fn) {
      watching.add(fn);
      return () => void watching.delete(fn);
    },
  };
}

/** Reads the store through its gate: the last value while asleep. */
export function through<T>(gate: Gate | null, last: { current: { v: T } | null }, read: () => T): T {
  if (gate && !gate.awake() && last.current) return last.current.v;
  const v = read();
  last.current = { v };
  return v;
}

/** The gate of the tab this is drawn in; none anywhere else. */
export const GateContext = createContext<Gate | null>(null);

/** A store read through the tab's gate, for a hook of any store's. */
export function useGated<T>(subscribe: (fn: () => void) => () => void, read: () => T): T {
  const gate = useContext(GateContext);
  const last = useRef<{ v: T } | null>(null);
  const hear = useCallback((fn: () => void) => (gate ? gate.hear(subscribe, fn) : subscribe(fn)), [gate, subscribe]);
  const now = () => through(gate, last, read);
  return useSyncExternalStore(hear, now, now);
}

const never = () => () => {};
const yes = () => true;

/** Whether the tab this is in is in front, for a pulse or a breath that
 *  needn't run where nobody sees it. */
export function useAwake(): boolean {
  const gate = useContext(GateContext);
  return useSyncExternalStore(gate?.watch ?? never, gate?.awake ?? yes, yes);
}
