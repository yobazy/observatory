// What's in each thread's reply box, kept while you move around the app, so
// a quick command can be put there to finish. Keyed by `hostId/agentId`:
// two machines may each have an agent-1.
import { useSyncExternalStore } from "react";

const drafts = new Map<string, string>();

export const draftKey = (hostId: string, agentId: string) => `${hostId}/${agentId}`;
const subs = new Set<() => void>();

export function setDraft(key: string, text: string) {
  if (text) drafts.set(key, text);
  else drafts.delete(key);
  subs.forEach((f) => f());
}

/** Every box with something in it, and hearing them change (keep.ts). */
export const allDrafts = () => Object.fromEntries(drafts);
export const onDrafts = (f: () => void) => (subs.add(f), () => void subs.delete(f));
/** Boxes as they were before the app restarted; one typed in since stays. */
export function restoreDrafts(kept: Record<string, string>) {
  for (const [k, v] of Object.entries(kept)) if (!drafts.has(k)) drafts.set(k, v);
  subs.forEach((f) => f());
}

/** Put words back in a box, before anything typed there since. */
export function putBack(key: string, text: string) {
  const now = draftOf(key).trim();
  setDraft(key, now ? `${text}\n${now}` : text);
}

export const draftOf = (key: string) => drafts.get(key) ?? "";

export function useDraft(key: string): [string, (t: string | ((t: string) => string)) => void] {
  const text = useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => draftOf(key),
    () => draftOf(key),
  );
  return [text, (t) => setDraft(key, typeof t === "function" ? t(draftOf(key)) : t)];
}
