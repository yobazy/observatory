// What each thread's turn is on (viewOffer.ts), noted by whoever reads its
// log, for the band's offer. A thread nobody reads has none.
import { useSyncExternalStore } from "react";
import { portOf } from "./serving";
import { getState } from "./store";
import type { Entry } from "./transcript";
import { doingIn, type Doing } from "./viewOffer";

const doing = new Map<string, Doing | null>();
const listeners = new Set<() => void>();

export function noteDoing(agentId: string, entries: Entry[]) {
  const ports = (getState().agentUrls[agentId] ?? []).map((u) => String(portOf(u.url)));
  const next = doingIn(entries, ports);
  if (JSON.stringify(next) === JSON.stringify(doing.get(agentId) ?? null)) return;
  doing.set(agentId, next);
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useDoing = (agentId: string): Doing | null => useSyncExternalStore(subscribe, () => doing.get(agentId) ?? null);
