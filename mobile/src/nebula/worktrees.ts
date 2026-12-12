// The phone's newWorktree (the desktop's src/nebula/worktrees.ts, without
// Tauri): CreateWorktree, then its row, which the daemon's upsert brings a
// moment after the Ack. The desktop's folder-trust and setup-script steps
// stay on the desktop: they read its local cards.
import type { Worktree } from "@shared/nebula/types";
import { request } from "./client";
import { createWorktreeBody } from "./newTask";
import { getApp, subscribe } from "./store";

/** Create a worktree on `branch` from `base` (null: the default branch).
 *  Resolves with its id once its row is in, or after `waitMs` regardless. */
export async function newWorktree(project: string, branch: string, base: string | null): Promise<string> {
  const created = await request("CreateWorktree", createWorktreeBody({ project, branch, base }));
  if (!created || !("Worktree" in created)) throw new Error("The daemon didn't return the new worktree.");
  await worktreeRow(created.Worktree);
  return created.Worktree;
}

/** The worktree's row, waiting a moment for the daemon's upsert to land. */
export function worktreeRow(id: string, waitMs = 3_000): Promise<Worktree | null> {
  const now = getApp().world.worktrees[id];
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = (w: Worktree | null) => {
      clearTimeout(timer);
      off();
      resolve(w);
    };
    const off = subscribe(() => {
      const w = getApp().world.worktrees[id];
      if (w) done(w);
    });
    const timer = setTimeout(() => done(null), waitMs);
  });
}
