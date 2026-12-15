// ⌘↩ and Open in its app (S140): a file opens in the app the Mac opens it
// with through `open_in_app` (open_in_app.rs), which opens it only inside a
// project's checkout or worktrees, the temp folders scratchpads live in, or
// the app's own folder, and never a program. A refusal flashes its reason.
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB, isPreview } from "./client";
import { flash, getState } from "./store";
import { projectRoots } from "./scopes";

const PROGRAM = /\.(app|command|sh|tool|terminal|pkg|dmg|workflow)\/?$/i;
const nameOf = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

/** Every project's checkout and worktree folders, for the check. */
function projectFolders(): string[] {
  const s = getState();
  return Object.keys(s.projects).flatMap((id) => projectRoots(id, s));
}

/** The browser preview has no disk: the same answers by the paths alone (a
 *  relative one is in the thread's checkout). */
function previewOpen(path: string, within: string[]) {
  const name = nameOf(path);
  const places = [...within, "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];
  if (PROGRAM.test(path)) return flash(`Won't open ${name}: it's a program`, 4000);
  const inside = !/^[/~]/.test(path) || places.some((r) => path === r || path.startsWith(`${r}/`));
  if (!inside) return flash(`Won't open ${name}: it's outside your projects`, 4000);
  flash(`Would open ${name} in its app.`);
}

/** Open `path` (a file or folder) in its app, or flash why not. */
export async function openInApp(path: string): Promise<void> {
  if (IS_WEB) return flash("Files open in their own apps in the Mac app", 4000);
  const within = projectFolders();
  if (isPreview()) return previewOpen(path, within);
  try {
    await invoke("open_in_app", { path, within });
  } catch (e) {
    flash(e instanceof Error ? e.message : String(e), 4000);
  }
}
