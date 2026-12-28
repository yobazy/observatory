// Worktrees the app makes itself (New task, Dispatch, fan-out, a lead's
// START). Every one goes through newWorktree(), so the app knows which
// folders it created: the only ones it pre-accepts an agent CLI's folder
// trust for (launch.ts, trust.rs).
import { invoke } from "@tauri-apps/api/core";
import { isPreview, request } from "./client";
import { getState } from "./store";
import { markCreated, shouldPreflight } from "./launch.ts";
import { runSetup } from "./workspaceHooks";
import { startError } from "./startErrors.ts";
import { hasSharedFiles, placeSharedFiles } from "./sharedFiles";
import type { AgentKind, Worktree } from "./types";

/** Create a worktree on `branch` and note that the app made it. Resolves
 *  with its id. */
export async function newWorktree(project: string, branch: string, base: string | null, opts: { setup?: boolean } = {}): Promise<string> {
  // Main brought up to origin first, so the work starts from what's merged (S87).
  await import("./mainSyncRunner").then((m) => m.syncBeforeNewTask(project)).catch(() => {});
  const created = await request("CreateWorktree", { project, branch, base }).catch((e) => {
    throw new Error(startError(e instanceof Error ? e.message : String(e)));
  });
  if (!created || !("Worktree" in created)) throw new Error("The daemon didn't return the new worktree.");
  const id = created.Worktree;
  // The project's shared files go in before the thread starts, so it finds
  // its .env; with none, nothing here holds the thread up.
  if (hasSharedFiles(project)) await adopt(id, opts.setup);
  else void adopt(id, opts.setup);
  return id;
}

/** Note a worktree the app had nebula make, put the project's shared files
 *  in it, then run its setup script in the background (unless New task
 *  skipped it): the thread starts meanwhile. */
async function adopt(id: string, setup = true) {
  markCreated(id);
  const wt = await worktreeRow(id);
  if (!wt) return;
  await placeSharedFiles(wt);
  if (setup) void runSetup(wt);
}

/** The same for the worktree CreatePrAgent made along with `agentId`, once
 *  the agent's row says which it is. */
export async function adoptWorktreeOf(agentId: string, waitMs = 3_000): Promise<void> {
  const deadline = Date.now() + waitMs;
  while (!getState().agents[agentId] && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  const id = getState().agents[agentId]?.worktree_id;
  if (id) await adopt(id);
}

/** The worktree's row, waiting a moment for the daemon's upsert to land
 *  after CreateWorktree's Ack. */
export async function worktreeRow(id: string, waitMs = 3_000): Promise<Worktree | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const wt = getState().worktrees[id];
    if (wt || Date.now() > deadline) return wt ?? null;
    await new Promise((r) => setTimeout(r, 100));
  }
}

const parent = (p: string) => p.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";

/** Pre-accept `kind`'s folder-trust prompt for a worktree the app made,
 *  when Settings has it on. Best effort: a failure only means the CLI asks
 *  as it always did, so it's logged, never thrown. */
export async function preflightTrust(kind: AgentKind, worktreeId: string): Promise<void> {
  const step = shouldPreflight(kind, worktreeId, getState().prefs.trustPreflight === true);
  if (!step || isPreview()) return;
  const wt = await worktreeRow(worktreeId);
  if (!wt || wt.is_main) return;
  const s = getState();
  const project = s.projects[wt.project_id];
  // The folders the project's checkouts sit in: the trust step refuses any
  // folder outside them, the home folder, and anything that isn't a checkout.
  const roots = new Set<string>();
  if (project) roots.add(project.repo_path);
  for (const w of Object.values(s.worktrees)) if (w.project_id === wt.project_id) roots.add(parent(w.path));
  await invoke<boolean>("trust_folder", { step, folder: wt.path, roots: [...roots] }).catch((e) =>
    console.warn(`[trust] ${wt.path}: ${e}`),
  );
}
