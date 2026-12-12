// A project, a checkout and a thread as the daemon sends them, for the hub tests.
export const project = (id, name, sort_order = 0) => ({ id, name, repo_path: `/r/${name}`, sort_order });

export const worktree = (id, project_id, branch = "main") => ({
  id,
  project_id,
  path: `/r/${id}`,
  branch,
  is_main: branch === "main",
  sort_order: 0,
});

export const agent = (id, worktree_id, over = {}) => ({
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
