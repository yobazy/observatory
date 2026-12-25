// What chatPlace.ts finds or makes the chats' folder with on `hostId`: that
// machine's connection and what the phone knows of it.
import type { Worktree } from "@shared/nebula/types";
import type { ChatDeps } from "./chatPlace";
import { conn, whenReady } from "./client";
import { getApp, liveOf, subscribe } from "./store";

const WAIT_MS = 15_000;

export function chatDeps(hostId: string): ChatDeps {
  const world = () => liveOf(getApp(), hostId).world;
  const of = (project: string) => Object.values(world().worktrees).find((w) => w.project_id === project);
  return {
    whenReady: () => whenReady(hostId),
    invoke: (cmd, args) => conn(hostId).invoke(cmd, args),
    request: (variant, body) => conn(hostId).request(variant, body),
    world,
    checkout(project) {
      const now = of(project);
      if (now) return Promise.resolve(now);
      return new Promise<Worktree | null>((resolve) => {
        const done = (w: Worktree | null) => {
          clearTimeout(timer);
          off();
          resolve(w);
        };
        const off = subscribe(() => {
          const w = of(project);
          if (w) done(w);
        });
        const timer = setTimeout(() => done(null), WAIT_MS);
      });
    },
  };
}
