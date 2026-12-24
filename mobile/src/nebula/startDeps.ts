// What startTask.ts starts a task with on `hostId`: that machine's
// connection and what the phone knows of it. New task's and Home's.
import { conn, whenReady } from "./client";
import type { StartDeps } from "./startTask";
import { getApp, liveOf } from "./store";
import { newWorktree } from "./worktrees";

export const startDeps = (hostId: string): StartDeps => ({
  whenReady: (id) => whenReady(id),
  read: (cmd, args) => conn(hostId).invoke(cmd, args),
  newWorktree: (project, branch, base) => newWorktree(hostId, project, branch, base),
  request: (variant, body) => conn(hostId).request(variant, body),
  namesIn: (w) =>
    Object.values(liveOf(getApp(), hostId).world.agents)
      .filter((a) => a.worktree_id === w)
      .map((a) => a.name),
});
