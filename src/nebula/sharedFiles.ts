// A project's shared files (sharedFileList.ts), placed in a worktree the app
// just made by shared_files.rs: before its thread starts, so the agent finds
// its .env, and before the setup script (workspaceHooks.ts). Paths are
// checked in Rust when added (here) and again when placed.
import { treeName } from "./copies";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { allCards } from "./cards";
import { flash, getState } from "./store";
import type { Worktree } from "./types";
import { sharedFilesOf, sharedNotice, type SharedFile, type SharedRun } from "./sharedFileList.ts";

/** Whether new worktrees of the project get any. */
export const hasSharedFiles = (projectId: string) => sharedFilesOf(allCards()[projectId]).length > 0;

/** Put the project's shared files in a worktree it just made. Never throws:
 *  a failure is shown, and the thread starts anyway. */
export async function placeSharedFiles(wt: Worktree): Promise<void> {
  const files = sharedFilesOf(allCards()[wt.project_id]);
  if (isPreview() || wt.is_main || !files.length) return;
  const root = getState().projects[wt.project_id]?.repo_path ?? "";
  try {
    const run = await invoke<SharedRun>("shared_files_apply", { root, worktree: wt.path, files });
    const notice = sharedNotice(treeName(wt), run);
    if (notice) flash(notice, 8000);
  } catch (e) {
    flash(`Shared files in ${treeName(wt)}: ${e}`, 8000);
  }
}

/** The path as the card keeps it, or throws why it's refused. */
export const checkSharedPath = (path: string) => invoke<string>("shared_file_check", { path });

/** The main checkout's ignored .env files and node_modules. */
export const suggestSharedFiles = (root: string) => invoke<SharedFile[]>("shared_files_suggest", { root });
