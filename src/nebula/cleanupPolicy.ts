// Whether a merged worktree on this machine can go when you ask, for Stages'
// Clean up: what the app knows keeps it (a live thread, recent work,
// uncommitted changes, a pin). cleanupRunner.ts asks git after it. What goes
// on its own is each machine's to decide (S160, src-tauri autoclean/).
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/workspace-cleanup/workspace-cleanup-policy.ts
import { holdsPrWork } from "./autoclean.ts";
import type { State } from "./store";
import type { GitState } from "./git";

/** Work this recent keeps a worktree whatever the rules say. */
export const GRACE_MS = 60 * 60_000;

export interface Verdict {
  worktreeId: string;
  branch: string;
  /** Why it stays; null when it may go. */
  keep: string | null;
  /** The commit it was judged at: cleanup.rs refuses if HEAD moved since. */
  head?: string | null;
}

export type PolicyState = Pick<State, "loaded" | "worktrees" | "agents" | "git" | "prs"> & {
  pinned?: Record<string, string[]>;
};

const LIVE = new Set(["fresh", "running", "needs_feedback"]);

/** When the worktree was last touched: its threads' last status change and
 *  its last commit, in ms. */
export function lastActivity(s: PolicyState, worktreeId: string, g: GitState | undefined): number {
  let at = 0;
  for (const a of Object.values(s.agents)) if (a.worktree_id === worktreeId) at = Math.max(at, a.status_changed_at);
  if (g && !("error" in g) && g.lastCommit) at = Math.max(at, g.lastCommit.time * 1000);
  return at;
}

/** Each worktree whose PR merged at the commit checked out, and what keeps
 *  it, before cleanup.rs's last checks. */
export function evaluate(s: PolicyState, now: number): Verdict[] {
  if (!s.loaded) return [];
  const out: Verdict[] = [];
  for (const wt of Object.values(s.worktrees)) {
    if (wt.is_main) continue;
    const g = s.git[wt.id];
    const pr = s.prs[wt.id];
    if (!g || "error" in g || pr?.kind !== "found" || pr.pr.state !== "merged" || !holdsPrWork(pr.pr, g.head)) continue;
    out.push({ worktreeId: wt.id, branch: wt.branch, keep: keeps(s, wt.id, g, now), head: g.head });
  }
  return out.sort((a, b) => a.branch.localeCompare(b.branch));
}

function keeps(s: PolicyState, id: string, g: Exclude<GitState, { error: string }>, now: number): string | null {
  const threads = Object.values(s.agents).filter((a) => a.worktree_id === id && !a.archived);
  if (threads.some((a) => LIVE.has(a.status) || a.alive)) return "a thread there is still open";
  if (now - lastActivity(s, id, g) < GRACE_MS) return "it was worked on in the last hour";
  if (threads.some((a) => s.pinned?.[id]?.includes(a.id))) return "a thread there is pinned";
  // New files aren't counted here: the app's own (.claude/settings.local.json,
  // .observatory/) are in every worktree, and cleanup.rs asks git which are yours.
  if (g.staged + g.unstaged + g.conflicted > 0) return "it has uncommitted changes";
  return null;
}
