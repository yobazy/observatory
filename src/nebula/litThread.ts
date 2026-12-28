// Which thread the lists light up: the open one, or in Decisions the one
// whose card you're on, as the Inbox beside it is the list of those.
import { useSyncExternalStore } from "react";
import { getState, subscribe } from "./store.ts";

let card: string | null = null;
const subs = new Set<() => void>();

/** Decisions says whose card it's on; null as it closes. */
export function onCard(agent: string | null) {
  if (card === agent) return;
  card = agent;
  subs.forEach((f) => f());
}

export function litThread(): string | null {
  const s = getState();
  if (s.view === "inbox") return card;
  return s.selectedSession && "Agent" in s.selectedSession ? s.selectedSession.Agent : null;
}

export const useLitThread = () =>
  useSyncExternalStore((f) => {
    subs.add(f);
    const off = subscribe(f);
    return () => (off(), void subs.delete(f));
  }, litThread);
