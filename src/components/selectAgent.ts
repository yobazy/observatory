import { setState } from "../nebula/store";
import type { Agent } from "../nebula/types";

/** Opens a thread, and the project it's in. */
export function selectAgent(agent: Agent) {
  setState((s) => ({
    selectedProject: s.worktrees[agent.worktree_id]?.project_id ?? s.selectedProject,
    selectedSession: { Agent: agent.id },
  }));
}
