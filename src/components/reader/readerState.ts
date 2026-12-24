// What the Read view reads from the app's state.
import { projectOfWorktree, type State } from "../../nebula/store";
import type { Agent } from "../../nebula/types";

/** The parts of the app's state the Read view draws from, so it redraws
 *  when they change and not on every change anywhere else. */
export function readerState(s: State, agent: Agent) {
  const wt = s.worktrees[agent.worktree_id];
  const pr = Object.values(s.worktrees)
    .filter((w) => w.project_id === wt?.project_id)
    .map((w) => s.prs[w.id])
    .find((p) => p?.kind === "found");
  return {
    wt,
    home: projectOfWorktree(s, agent.worktree_id),
    prUrl: pr?.kind === "found" ? pr.pr.url : null,
    queue: s.queue[agent.id],
    /** Stopped at a usage limit, which holds what you send (limits.ts). */
    limited: agent.kind === "claude" && !!s.limits[agent.id],
    runs: s.shellRuns[agent.id],
    git: s.git[agent.worktree_id],
    prefs: s.prefs,
  };
}
