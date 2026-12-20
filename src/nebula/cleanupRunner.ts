// Runs the worktree cleanup policy (cleanupPolicy.ts): a dry run for
// Settings' list, and, once you've OK'd the first list, removal of what's
// due on the PR poll's schedule (every 10 minutes at most). Each removal is
// judged again right before it happens, against the app's state then and
// git's own answer (cleanup.rs: HEAD unmoved, nothing uncommitted, nothing
// unpushed unless its PR merged it), and goes through nebula's
// DeleteWorktree without force, so git refuses a checkout with changes.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { cleanUp } from "./prs";
import { flash, getState } from "./store";
import { evaluate, runsAlone, worktreeRoot, type Verdict } from "./cleanupPolicy.ts";
import type { Worktree } from "./types";

const EVERY_MS = 10 * 60_000;
let lastRun = 0;
let running = false;

const policyNow = () => ({ ...(getState().prefs.cleanup ?? {}), on: true });

/** cleanup.rs's last word on removing one worktree: why it must stay, or
 *  null. Read from git right then: the folder is a linked worktree of its
 *  repo inside the project's worktree folder, HEAD is still `head`, nothing
 *  uncommitted but the app's own files, and nothing unpushed unless `merged`.
 *  Also used by autoclean (prs.ts) for worktrees whose PR merged. `auto`: the
 *  app would remove it on its own, which it does on this Mac only. */
export async function gitKeeps(
  wt: Worktree,
  o: { head: string | null | undefined; merged: boolean; anyLocalFiles: boolean; auto?: boolean },
): Promise<string | null> {
  const s = getState();
  const machine = s.machineOf[wt.id];
  if (o.auto && machine) return `it's on ${machine}: only you or a lead removes worktrees there`;
  if (isPreview()) {
    // No git to ask in the browser mock: new files keep it, as they would there.
    const g = s.git[wt.id];
    return g && !("error" in g) && g.untracked > 0 ? "it has new files" : null;
  }
  const project = s.projects[wt.project_id];
  if (!s.worktrees[wt.id] || !project) return "it's gone";
  const linked = Object.values(s.worktrees).filter((w) => w.project_id === wt.project_id && !w.is_main);
  const root = worktreeRoot(linked.map((w) => w.path));
  const check = await invoke<{ keep: string | null }>("cleanup_check", {
    path: wt.path,
    repo: project.repo_path,
    roots: root ? [root] : [],
    anyLocalFiles: o.anyLocalFiles,
    head: o.head ?? null,
    merged: o.merged,
  }).catch((e) => ({ keep: `couldn't check it: ${e}` }));
  return check.keep;
}

/** cleanup.rs's verdict on one worktree the policy would remove. */
async function confirm(v: Verdict): Promise<Verdict> {
  if (v.keep || isPreview()) return v;
  const wt = getState().worktrees[v.worktreeId];
  if (!wt) return { ...v, keep: "it's gone" };
  const keep = await gitKeeps(wt, {
    head: v.head,
    merged: v.reason === "merged",
    anyLocalFiles: (policyNow().keepWhen ?? "any-local-files") === "any-local-files",
    auto: true,
  });
  return { ...v, keep };
}

/** The policy's verdicts with cleanup.rs's checks added. */
export async function previewCleanup(now = Date.now()): Promise<Verdict[]> {
  const s = getState();
  const out: Verdict[] = [];
  for (const v of evaluate({ ...s, pinned: s.prefs.pinnedTasks }, policyNow(), now)) out.push(await confirm(v));
  return out;
}

/** One worktree judged afresh: the policy on the app's state now, then git. */
async function again(id: string, now: number): Promise<Verdict | null> {
  const s = getState();
  const v = evaluate({ ...s, pinned: s.prefs.pinnedTasks }, policyNow(), now).find((x) => x.worktreeId === id);
  return v ? confirm(v) : null;
}

/** Remove what's due, when the policy runs on its own. From the PR poll. */
export async function runCleanup(now = Date.now()) {
  const s = getState();
  if (!runsAlone(s.prefs.cleanup) || running || now - lastRun < EVERY_MS || !s.loaded) return;
  running = true;
  lastRun = now;
  try {
    for (const due of await previewCleanup(now)) {
      if (due.keep) continue;
      // Time passed while the others were removed (an archive script can take
      // two minutes): judge it again now.
      const v = await again(due.worktreeId, Date.now());
      if (!v || v.keep || !runsAlone(getState().prefs.cleanup)) continue;
      const wt = getState().worktrees[v.worktreeId];
      if (!wt) continue;
      const why = v.reason === "merged" ? "its PR merged" : `nobody touched it for ${getState().prefs.cleanup?.idleDays} days`;
      await cleanUp(wt, false, v.reason === "merged", `Cleaned up ${wt.branch}: ${why}`).catch((e) =>
        flash(`Couldn't clean up ${wt.branch}: ${e instanceof Error ? e.message : String(e)}`),
      );
    }
  } finally {
    running = false;
  }
}
