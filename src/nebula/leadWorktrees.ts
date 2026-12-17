// The project's worktrees as a lead's REMOVE sees them (decide() in
// leadActions.ts). Value imports name their .ts files: tests load it in Node.
import { isDetached, worktreeName } from "./branches.ts";
import type { DecideContext } from "./leadActions.ts";
import type { AgentStatus } from "./types";

/** What decide() knows of a project's worktrees, keyed by the name a lead
 *  writes after REMOVE (worktreeName): a detached checkout goes by its
 *  folder's, and counts as merged once main has every commit it holds, since
 *  with no branch there's no PR to find; that's a moment task's worktree once
 *  its PR merged and its thread left it on the merge commit. */
export function worktreeFacts(
  s: {
    worktrees: Record<string, { id: string; project_id: string; path: string; branch: string; is_main: boolean }>;
    prs: Record<string, { kind: string; pr?: { state: string } } | undefined>;
    git: Record<string, { error: string } | { staged: number; unstaged: number; untracked: number; conflicted: number; baseAhead: number | null } | undefined>;
    agents: Record<string, { worktree_id: string; archived: boolean; status: AgentStatus }>;
  },
  projectId: string,
): DecideContext["worktrees"] {
  const out: DecideContext["worktrees"] = {};
  for (const w of Object.values(s.worktrees)) {
    if (w.project_id !== projectId) continue;
    const p = s.prs[w.id];
    const g = s.git[w.id];
    const status = g && !("error" in g) ? g : null;
    out[worktreeName(w)] = {
      main: w.is_main,
      merged: (p?.kind === "found" && p.pr?.state === "merged") || (isDetached(w) && status?.baseAhead === 0),
      clean: status ? status.staged + status.unstaged + status.untracked + status.conflicted === 0 : undefined,
      busy: Object.values(s.agents).some((a) => a.worktree_id === w.id && !a.archived && ["fresh", "running", "needs_feedback"].includes(a.status)),
    };
  }
  return out;
}
