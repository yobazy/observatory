// A checkout's changes and files from the machine: `git_status`, `git_diff`
// (parsed by the desktop's diffParse.ts, shared), `list_dir`, `quick_open`
// and a file's text through `open_preview` / `read_preview_text`, the same
// commands the desktop's review and file views use.
import type { Worktree } from "@shared/nebula/types";
import { parsePatch, untrackedFile, type DiffFile, type RawDiff } from "@shared/nebula/diffParse";
import type { DirEntry, QuickMatch } from "@shared/nebula/fileText";
import { invoke } from "./client";
import { getApp } from "./store";

export interface GitStatus {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  insertions: number;
  deletions: number;
  baseAhead: number | null;
  lastCommit: { subject: string; time: number } | null;
}

/** The main checkout's branch, when `wt` is another: what "the whole
 *  branch" is measured from. */
export function baseBranch(wt: Worktree): string | null {
  const main = Object.values(getApp().world.worktrees).find((w) => w.project_id === wt.project_id && w.is_main);
  return main && main.id !== wt.id ? main.branch : null;
}

export const gitStatus = (wt: Worktree) => invoke<GitStatus>("git_status", { path: wt.path, base: baseBranch(wt) });

export type Scope = "uncommitted" | "branch";

export interface Changes {
  files: DiffFile[];
  truncated: boolean;
  against: string;
}

export async function loadChanges(wt: Worktree, scope: Scope): Promise<Changes> {
  const raw = await invoke<RawDiff>("git_diff", { path: wt.path, base: scope === "branch" ? baseBranch(wt) : null });
  return { files: filesOf(raw), truncated: raw.truncated, against: raw.against };
}

/** The diff's files, untracked ones too, by path. */
export function filesOf(raw: RawDiff): DiffFile[] {
  return [...parsePatch(raw.patch), ...raw.untracked.map(untrackedFile)].sort((a, b) => a.path.localeCompare(b.path));
}

export const listDir = (root: string, dir: string) => invoke<DirEntry[]>("list_dir", { root, dir });
export const quickOpen = (root: string, query: string) => invoke<QuickMatch[]>("quick_open", { root, query, recent: [], limit: 60 });

/** A file's text: the machine lets it be read once it's opened for preview. */
export async function readFile(root: string, rel: string): Promise<{ path: string; text: string; kind: string }> {
  const file = await invoke<{ path: string; kind: string; size: number }>("open_preview", { path: `${root}/${rel}` });
  if (file.kind !== "text" && file.kind !== "markdown" && file.kind !== "csv" && file.kind !== "html")
    throw new Error(`${rel.split("/").pop()} is a ${file.kind} file: open it on the Mac.`);
  return { path: file.path, kind: file.kind, text: await invoke<string>("read_preview_text", { path: file.path }) };
}
