// git's word before you or a lead removes a worktree (cleanup.rs), on the
// machine it's on.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { getState } from "./store";
import type { Worktree } from "./types";

/** cleanup.rs's last word on removing one worktree: why it must stay, or
 *  null. Read from git right then: the folder is a linked worktree of its
 *  repo, HEAD is still `head`, nothing
 *  uncommitted but the app's own files, and nothing unpushed unless `merged`. */
export async function gitKeeps(
  wt: Worktree,
  o: { head: string | null | undefined; merged: boolean; anyLocalFiles: boolean },
): Promise<string | null> {
  const s = getState();
  if (isPreview()) {
    // No git to ask in the browser mock: new files keep it, as they would there.
    const g = s.git[wt.id];
    return g && !("error" in g) && g.untracked > 0 ? "it has new files" : null;
  }
  const project = s.projects[wt.project_id];
  if (!s.worktrees[wt.id] || !project) return "it's gone";
  const check = await invoke<{ keep: string | null }>("cleanup_check", {
    path: wt.path,
    repo: project.repo_path,
    // Its machine works out the project's folders; one from before that did
    // is told the folder this one is in.
    roots: [wt.path.replace(/\/+$/, "").replace(/\/[^/]*$/, "")],
    anyLocalFiles: o.anyLocalFiles,
    head: o.head ?? null,
    merged: o.merged,
  }).catch((e) => ({ keep: `couldn't check it: ${e}` }));
  return check.keep;
}
