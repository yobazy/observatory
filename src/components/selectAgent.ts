import { getState, setState } from "../nebula/store";
import { openOnPick, setSidebarPrefs } from "../nebula/sidebarLayout";
import type { Agent } from "../nebula/types";

/** Opens a thread, and the project it's in, unfolded in the list so the
 *  thread shows there. */
export function selectAgent(agent: Agent) {
  const project = getState().worktrees[agent.worktree_id]?.project_id;
  if (project) setSidebarPrefs((p) => openOnPick(p, project));
  setState((s) => ({
    selectedProject: s.worktrees[agent.worktree_id]?.project_id ?? s.selectedProject,
    selectedSession: { Agent: agent.id },
  }));
}
