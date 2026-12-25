// What each thread's turn is on (viewOffer.ts), noted by whoever reads its
// log, for the band's offer. Once nobody reads it, it has none: what it said
// last would be of a turn long over.
import { useSyncExternalStore } from "react";
import { portOf } from "./serving";
import { getState } from "./store";
import type { Entry } from "./transcript";
import { doingIn, type Doing } from "./viewOffer";

const doing = new Map<string, Doing | null>();
const readers = new Map<string, number>();
const listeners = new Set<() => void>();

export function noteDoing(agentId: string, entries: Entry[]) {
  const ports = (getState().agentUrls[agentId] ?? []).map((u) => String(portOf(u.url)));
  const next = doingIn(entries, ports);
  if (JSON.stringify(next) === JSON.stringify(doing.get(agentId) ?? null)) return;
  doing.set(agentId, next);
  listeners.forEach((l) => l());
}

/** Someone reads the thread's log, until what this returns is called. */
export function readingLog(agentId: string): () => void {
  readers.set(agentId, (readers.get(agentId) ?? 0) + 1);
  return () => {
    const left = (readers.get(agentId) ?? 1) - 1;
    readers.set(agentId, left);
    if (left || !doing.delete(agentId)) return;
    listeners.forEach((l) => l());
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useDoing = (agentId: string): Doing | null => useSyncExternalStore(subscribe, () => doing.get(agentId) ?? null);
