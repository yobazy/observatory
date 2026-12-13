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

let mode: PaneMode | null = null;

/** Terminal or reader, remembered on this device: what a worktree with no
 *  arrangement of its own opens on (splitsStore.ts). A phone (the web build)
 *  starts in the reader; the Mac app in the terminal. */
export function paneMode(): PaneMode {
  if (mode) return mode;
  const first: PaneMode = IS_WEB ? "read" : "terminal";
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === "read" || saved === "terminal" ? saved : first;
  } catch {
    return first;
  }
}

const requests = new Set<(m: PaneMode) => void>();

/** Hear what the open thread shows change (metricsDesktop.ts). */
export const onPaneMode = watch;

/** Remember `m` as this device's choice: what worktrees with no
 *  arrangement of their own start on. */
export function rememberPaneMode(m: PaneMode) {
  mode = m;
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    // Remembering it is a nicety.
  }
}

/** Show the open thread as `m` (the cards open it, splitsStore.ts), and
 *  start new worktrees on it. */
export function setPaneMode(m: PaneMode) {
  rememberPaneMode(m);
  requests.forEach((f) => f(m));
}

let onScreen: (() => PaneMode) | null = null;
/** The cards say what the open thread shows now (splitsStore.ts). */
export const tellShown = (fn: () => PaneMode) => {
  onScreen = fn;
};
/** The cards changed: what the open thread shows may have (splitsStore.ts). */
export const shownChanged = notify;
/** What the open thread shows now: Read when a card has its conversation
 *  (a marked moment records it). */
export const shownMode = (): PaneMode => onScreen?.() ?? paneMode();

/** What the open thread shows, and a way to change it (the phone's ⋯ sheet). */
export function usePaneMode(): [PaneMode, (m: PaneMode) => void] {
  const m = useSyncExternalStore(watch, shownMode);
  return [m, setPaneMode];
}

/** Called whenever something asks for the open thread as `m`. */
export function onPaneRequest(fn: (m: PaneMode) => void): () => void {
  requests.add(fn);
  return () => void requests.delete(fn);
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
