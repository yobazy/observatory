import type { Agent, Project, Worktree } from "@shared/nebula/types";

export const project = (id: string, name: string, sort_order = 0): Project => ({ id, name, repo_path: `/r/${name}`, sort_order });
export const worktree = (id: string, project_id: string, branch = "main"): Worktree => ({
  id,
  project_id,
  path: `/r/${id}`,
  branch,
  is_main: branch === "main",
  sort_order: 0,
});
export const agent = (id: string, worktree_id: string, over: Partial<Agent> = {}): Agent => ({
  id,
  worktree_id,
  name: id,
  status: "finished",
  archived: false,
  archived_at: 0,
  unseen: false,
  status_changed_at: 1000,
  kind: "claude",
  custom_harness: null,
  model: null,
  effort: null,
  session_id: `s-${id}`,
  cloud_session_id: null,
  issue_url: null,
  role: "worker",
  sort_order: 0,
  alive: true,
  recent_prompts: [],
  ...over,
});
