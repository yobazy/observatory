// Worktrees stacked on another agent's branch (S89): New task's From cut
// them from that branch's tip, and their threads' rows say "on top of
// <branch>". nebula doesn't keep where a branch was cut from, so the app
// does, by worktree id, in localStorage. withStack() is the pure part.
import { useSyncExternalStore } from "react";

const KEY = "observatory.stacks";
/** Kept at most: the newest. */
export const MAX_STACKS = 300;

export type Stacks = Record<string, string>;

/** `rec` with worktree `id` on top of `branch`, the oldest dropped past the cap. */
export function withStack(rec: Stacks, id: string, branch: string): Stacks {
  const { [id]: _old, ...rest } = rec;
  const entries = [...Object.entries(rest), [id, branch] as const];
  return Object.fromEntries(entries.slice(-MAX_STACKS));
}

function read(): Stacks {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => typeof v === "string")) as Stacks;
  } catch {
    return {};
  }
}

let stacks: Stacks | null = null;
const listeners = new Set<() => void>();
const all = () => (stacks ??= read());

export function recordStack(worktreeId: string, branch: string) {
  stacks = withStack(all(), worktreeId, branch);
  try {
    localStorage.setItem(KEY, JSON.stringify(stacks));
  } catch {
    // Without storage the note lasts until the app quits.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The branch this worktree was stacked on, if New task stacked it. */
export function useStackedOn(worktreeId: string | undefined): string | null {
  const rec = useSyncExternalStore(subscribe, all);
  return (worktreeId && rec[worktreeId]) || null;
}
