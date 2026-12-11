// How a thread starts out (its terminal, or read as a conversation), and threads
// whose conversation is stood in for: `scripts/drive replay` puts a marked
// moment's thread on a sandbox thread, so the reader shows what you saw.
import { useSyncExternalStore } from "react";
import type { Transcript } from "./transcript.ts";
import { IS_WEB } from "../web/platform.ts";

export type PaneMode = "terminal" | "read";

const MODE_KEY = "observatory.paneMode";
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const watch = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Terminal or reader, remembered on this device: what a worktree with no
 *  arrangement of its own opens on (splitsStore.ts). A phone (the web build)
 *  starts in the reader; the Mac app in the terminal. */
export function paneMode(): PaneMode {
  const first: PaneMode = IS_WEB ? "read" : "terminal";
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === "read" || saved === "terminal" ? saved : first;
  } catch {
    return first;
  }
}

let mode: PaneMode | null = null;
const requests = new Set<(m: PaneMode) => void>();

/** Show the open thread as `m` (the cards open it, splitsStore.ts), and
 *  start new worktrees on it. */
export function setPaneMode(m: PaneMode) {
  mode = m;
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    // Remembering it is a nicety.
  }
  notify();
  requests.forEach((f) => f(m));
}

/** Called whenever something asks for the open thread as `m`. */
export function onPaneRequest(fn: (m: PaneMode) => void): () => void {
  requests.add(fn);
  return () => void requests.delete(fn);
}

export function usePaneMode(): [PaneMode, (m: PaneMode) => void] {
  const m = useSyncExternalStore(watch, () => (mode ??= paneMode()));
  return [m, setPaneMode];
}

const standIns = new Map<string, Transcript>();

/** Show `thread` as agent `id`'s conversation, until the app reloads. */
export function standIn(id: string, thread: Transcript) {
  standIns.set(id, thread);
  notify();
}

/** The conversation stood in for agent `id`, if any, for readers outside
 *  React (Decisions). */
export const stoodIn = (id: string): Transcript | null => standIns.get(id) ?? null;

export function useStandIn(id: string | undefined): Transcript | null {
  return useSyncExternalStore(watch, () => (id ? (standIns.get(id) ?? null) : null));
}
