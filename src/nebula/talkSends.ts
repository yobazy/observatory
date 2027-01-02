// What you sent a lead or the assistant from its chat that its log doesn't
// have yet, by thread and session: kept out of the chat, so a look at the
// terminal or another thread doesn't lose sight of it. One the log never
// gets (a command, or two messages it wrote as one) goes once the thread has
// rested a while. The picks you haven't sent are kept the same way.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { OnItsWay } from "./topTalk.ts";

const listeners = new Set<() => void>();
const watch = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

// A model or effort switch can wait on the log before it reaches the queue.
// Put it in line as soon as you pick it, ahead of what you send next.
// The menu needs to see these too. A message (no command) separates
// the switches before it from the ones you can still change.
type InLine = { id: string; text: string; done: Promise<unknown> };
const lines = new Map<string, InLine[]>();
let serial = 0;

export function inOrder<T>(thread: string, go: () => Promise<T>, command = ""): Promise<T> {
  const line = lines.get(thread) ?? [];
  const next = (line.at(-1)?.done ?? Promise.resolve()).then(go, go);
  lines.set(thread, [...line, { id: `pending-${++serial}`, text: command, done: next }]);
  listeners.forEach((l) => l());
  const clear = () => {
    const rest = lines.get(thread)!.slice(1);
    if (rest.length) lines.set(thread, rest);
    else lines.delete(thread);
    listeners.forEach((l) => l());
  };
  void next.then(clear, clear);
  return next;
}

export function usePendingSends(thread: string) {
  return useSyncExternalStore(watch, () => lines.get(thread));
}

const NONE: readonly OnItsWay[] = [];
const REST_MS = 30_000;
const all = new Map<string, readonly OnItsWay[]>();

export function setSends(thread: string, next: (was: readonly OnItsWay[]) => readonly OnItsWay[]) {
  const now = next(all.get(thread) ?? NONE);
  if (now.length) all.set(thread, now);
  else all.delete(thread);
  listeners.forEach((l) => l());
}

/** What's on its way to a thread now. */
export const sendsNow = (thread: string): readonly OnItsWay[] => all.get(thread) ?? NONE;

/** `resting`: its thread is at its prompt with nothing queued, so what it
 *  hasn't logged by now isn't coming. */
export function useSends(thread: string, resting: boolean): [readonly OnItsWay[], (next: (was: readonly OnItsWay[]) => readonly OnItsWay[]) => void] {
  const sends = useSyncExternalStore(watch, () => all.get(thread) ?? NONE);
  const set = useCallback((next: (was: readonly OnItsWay[]) => readonly OnItsWay[]) => setSends(thread, next), [thread]);
  useEffect(() => {
    if (!resting || !sends.length) return;
    const t = setTimeout(() => set((s) => s.filter((m) => Date.now() - m.at < REST_MS)), REST_MS);
    return () => clearTimeout(t);
  }, [resting, sends, set]);
  return [sends, set];
}
