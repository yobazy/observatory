// What's in each thread's reply box, kept while you move around the app, so
// a quick command can be put there to finish.
import { useSyncExternalStore } from "react";

const drafts = new Map<string, string>();
const subs = new Set<() => void>();

export function setDraft(agentId: string, text: string) {
  if (text) drafts.set(agentId, text);
  else drafts.delete(agentId);
  subs.forEach((f) => f());
}

export const draftOf = (agentId: string) => drafts.get(agentId) ?? "";

export function useDraft(agentId: string): [string, (t: string | ((t: string) => string)) => void] {
  const text = useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => draftOf(agentId),
    () => draftOf(agentId),
  );
  return [text, (t) => setDraft(agentId, typeof t === "function" ? t(draftOf(agentId)) : t)];
}
