// Keeping each project's main branch up to date (S87) in the app. The
// machine syncs on its own clock (src-tauri sync/watch.rs: 30 s after start,
// then every 15 minutes); the app adds its triggers, which the machine checks
// against its schedule: window focus (at most every 5 minutes a project), a
// PR the app watches merging, and New task about to make a worktree (waited
// on for 10 s at most). It also shows what came of each sync (mainSync.ts)
// and passes on the switches and the menu's actions. Another machine's
// projects go to that machine (remoteRoute.ts routes by `repo`), whose serve
// syncs them itself; their status is read again on focus. The browser
// preview has none of it.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview } from "./client";
import { refreshGit } from "./git";
import { OWN_THREAD } from "./ownThread";
import { flash, getState, projectWorktrees, subscribe, useAppState, type State } from "./store";
import { SYNC_EVENT, withSync, type SyncMode, type SyncStatus, type SyncView } from "./mainSync.ts";
import type { Project } from "./types";

interface Sync {
  /** The machine's "Keep main up to date"; null until read. */
  on: boolean | null;
  repos: Record<string, SyncStatus>;
}

let state: Sync = { on: null, repos: {} };
const subs = new Set<() => void>();
const set = (next: Partial<Sync>) => {
  state = { ...state, ...next };
  subs.forEach((f) => f());
};
const useSync = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Waited on before New task makes its worktree, at most. */
const NEW_TASK_WAIT_MS = 10_000;

/** The projects, grouped by the machine they're on (null: this one). */
function byMachine(s: State): Map<string | null, string[]> {
  const out = new Map<string | null, string[]>();
  for (const p of Object.values(s.projects)) {
    const m = s.machineOf[p.id] ?? null;
    out.set(m, [...(out.get(m) ?? []), p.repo_path]);
  }
  return out;
}

/** Show what the machine said of a project, and fresh ahead/behind numbers
 *  for its checkouts once a sync has fetched. */
function took(s: SyncStatus) {
  const was = state.repos[s.repo];
  set({ repos: withSync(state.repos, s) });
  if (s.last && s.last.triedAt !== was?.last?.triedAt) {
    const app = getState();
    const project = Object.values(app.projects).find((p) => p.repo_path === s.repo);
    if (project) void refreshGit(projectWorktrees(app, project.id).map((w) => w.id));
  }
}

async function load() {
  if (isPreview()) return;
  for (const [machine, repos] of byMachine(getState())) {
    const view = await invoke<SyncView>("sync_status", { repos }).catch(() => null);
    if (!view) continue;
    view.repos.forEach(took);
    if (machine === null) set({ on: view.on });
  }
}

/** Ask the machine to sync `repo` as `why` would ("focus", "merge",
 *  "new-task"; none for Sync now). It decides whether it's due. */
async function ask(repo: string, why: string | null): Promise<SyncStatus | null> {
  if (isPreview()) return null;
  try {
    const s = await invoke<SyncStatus>("sync_project", { repo, why });
    took(s);
    return s;
  } catch {
    // Unreachable machine, a folder gone: said elsewhere; tried again later.
    return null;
  }
}

let focusing = false;
async function onFocus() {
  if (focusing) return;
  focusing = true;
  try {
    for (const p of Object.values(getState().projects)) await ask(p.repo_path, "focus");
    await load();
  } finally {
    focusing = false;
  }
}

/** A PR merged: its project's main has something new. `path` is any
 *  checkout of it. The main window sees it merge too, so a thread's own
 *  doesn't ask again. */
export function syncAfterMerge(path: string) {
  if (OWN_THREAD) return;
  const s = getState();
  const wt = Object.values(s.worktrees).find((w) => w.path === path);
  const project = wt ? s.projects[wt.project_id] : Object.values(s.projects).find((p) => p.repo_path === path);
  if (project) void ask(project.repo_path, "merge");
}

/** Before New task cuts a worktree from main: sync it first, waiting 10 s
 *  at most, so the work starts from what's merged. */
export async function syncBeforeNewTask(projectId: string) {
  const p = getState().projects[projectId];
  if (!p) return;
  await Promise.race([ask(p.repo_path, "new-task"), new Promise((r) => setTimeout(r, NEW_TASK_WAIT_MS))]);
}

/** Mount once: reads every project's sync when the daemon connects, hears
 *  changes, and syncs on focus and when a watched PR merges. */
export function useMainSyncWatch() {
  const connected = useAppState().link.state === "connected";
  useEffect(() => {
    if (connected) void load();
  }, [connected]);
  useEffect(() => {
    if (isPreview()) return;
    const off = listen<SyncStatus>(SYNC_EVENT, (e) => took(e.payload));
    const focus = () => void onFocus();
    window.addEventListener("focus", focus);
    // A thread's PR that merges (the PR line's own watch, prs.ts).
    let prs = getState().prs;
    const offStore = subscribe(() => {
      const s = getState();
      if (s.prs === prs) return;
      for (const [id, now] of Object.entries(s.prs)) {
        const was = prs[id];
        if (now.kind !== "found" || now.pr.state !== "merged") continue;
        if (was?.kind === "found" && was.pr.number === now.pr.number && was.pr.state === "merged") continue;
        // Only a change seen here: not every merged PR there is at start.
        if (!was) continue;
        const wt = s.worktrees[id];
        const project = wt && s.projects[wt.project_id];
        if (project) void ask(project.repo_path, "merge");
      }
      prs = s.prs;
    });
    return () => {
      void off.then((f) => f());
      window.removeEventListener("focus", focus);
      offStore();
    };
  }, []);
}

export const useSyncOf = (repo: string | undefined): SyncStatus | null => {
  const s = useSync();
  return repo ? (s.repos[repo] ?? null) : null;
};

export const useSyncOn = () => useSync().on;

export const syncOf = (repo: string): SyncStatus | null => state.repos[repo] ?? null;

/** The menu's Sync now. */
export async function syncNow(project: Project) {
  if (isPreview()) return flash(`Synced ${project.name}'s main`);
  flash(`Syncing ${project.name}'s main…`, 60_000);
  try {
    const s = await invoke<SyncStatus>("sync_project", { repo: project.repo_path, why: null });
    took(s);
    const last = s.last;
    const branch = last?.branch ?? "main";
    if (!last) flash(`${project.name} isn't a git repo, so there's no main to sync.`);
    else if (last.state === "skipped") flash(`Didn't sync ${branch}: ${last.reason ?? "skipped"}`, 8000);
    else flash(`${project.name}'s ${branch} is up to date with origin`);
  } catch (e) {
    flash(`Couldn't sync: ${errText(e)}`, 6000);
  }
}

/** A project's Default · On · Off (its settings page, and the menu's
 *  "Stop syncing this project"). */
export async function setSyncMode(repo: string, mode: SyncMode) {
  try {
    const view = await invoke<SyncView>("set_main_sync", { on: null, repo, mode });
    view.repos.forEach(took);
  } catch (e) {
    flash(`Couldn't change it: ${errText(e)}`, 6000);
  }
}

/** Settings › Projects › Defaults: "Keep main up to date". */
export async function setSyncOn(on: boolean) {
  try {
    const view = await invoke<SyncView>("set_main_sync", { on, repo: null, mode: null });
    set({ on: view.on });
    await load();
  } catch (e) {
    flash(`Couldn't change it: ${errText(e)}`, 6000);
  }
}

export async function stopSyncing(project: Project) {
  const was = syncOf(project.repo_path)?.mode ?? "default";
  await setSyncMode(project.repo_path, "off");
  flash(`${project.name}'s main won't be synced on its own any more`, 8000, {
    label: "Undo",
    run: () => void setSyncMode(project.repo_path, was),
  });
}

interface Matched {
  branch: string;
  backup: string;
  from: string;
  to: string;
}

/** "Move my commits to a branch and match origin", with an Undo. */
export async function moveCommits(project: Project) {
  const repo = project.repo_path;
  try {
    const m = await invoke<Matched>("sync_move_commits", { repo });
    void load();
    flash(`Moved ${m.branch}'s own commits to ${m.backup}; ${m.branch} now matches origin`, 12_000, {
      label: "Undo",
      run: async () => {
        try {
          took(await invoke<SyncStatus>("sync_undo_move", { repo, matched: m }));
          flash(`${m.branch} is back where it was`);
        } catch (e) {
          flash(`Couldn't undo: ${errText(e)}`, 8000);
        }
      },
    });
  } catch (e) {
    flash(`Couldn't move them: ${errText(e)}`, 8000);
  }
}
