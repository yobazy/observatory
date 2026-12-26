// A project's worktree scripts (its card's setup and archive commands, or
// the repo's orca.yaml when the card says to), run by workspace_hooks.rs:
// setup right after Observatory creates a worktree, in the background so the
// thread starts meanwhile; archive just before Observatory removes one.
// Either failing is shown, and blocks nothing.
import { treeName } from "./copies";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { allCards } from "./cards";
import { flash, getState } from "./store";
import type { Worktree } from "./types";

import { hookNotice, type HookRun } from "./workspaceHookText.ts";

const base = (p: string) => p.replace(/\/+$/, "").split("/").pop() ?? p;

async function run(kind: "setup" | "archive", wt: Worktree): Promise<HookRun | null> {
  if (isPreview() || wt.is_main) return null;
  const card = allCards()[wt.project_id];
  const command = kind === "setup" ? card?.setupCommand : card?.archiveCommand;
  if (!command?.trim() && !card?.useOrcaYaml) return null;
  const project = getState().projects[wt.project_id];
  return invoke<HookRun | null>("workspace_hook", {
    kind,
    root: project?.repo_path ?? "",
    worktree: wt.path,
    name: base(wt.path),
    command: command?.trim() || null,
    orca: card?.useOrcaYaml === true,
  });
}

/** Whether a new worktree in `projectId` has a setup script to run. */
export function hasSetup(projectId: string): boolean {
  const card = allCards()[projectId];
  return !!card?.setupCommand?.trim() || card?.useOrcaYaml === true;
}

/** Run the project's setup script in a worktree it just made. */
export async function runSetup(wt: Worktree): Promise<void> {
  const r = await run("setup", wt).catch((e) => ({ ok: false, code: null, timed_out: false, log: "", tail: String(e) }) as HookRun);
  if (r) flash(hookNotice("setup", treeName(wt), r), r.ok ? undefined : 8000);
}

/** Run the project's archive script before a worktree goes. */
export async function runArchive(wt: Worktree): Promise<void> {
  const r = await run("archive", wt).catch((e) => ({ ok: false, code: null, timed_out: false, log: "", tail: String(e) }) as HookRun);
  if (r && !r.ok) flash(hookNotice("archive", treeName(wt), r), 8000);
}
