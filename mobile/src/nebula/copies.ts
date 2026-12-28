// Asks each machine what its checkouts on no branch are copies of, and keeps
// the answers (copyFacts.ts), as the desktop does (src/nebula/copies.ts): one
// question to a project, while the app is in front, for the ones not asked
// about yet or whose pull request can still change.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { copyCommit, copyDue, keepCopy, type CopiesAnswer } from "@shared/nebula/copyName";
import type { Worktree } from "@shared/nebula/types";
import { conn } from "./client";
import { allCopies, copyKey, noteCopies, onCopies, treeName } from "./copyFacts";
import { getApp, liveOf, online, subscribe } from "./store";

const LOOK_MS = 30_000;
/** Projects being asked about, by machine. */
const asking = new Set<string>();

async function ask(hostId: string, project: string, trees: Worktree[]) {
  const path = liveOf(getApp(), hostId).world.projects[project]?.repo_path ?? trees[0].path;
  let got: CopiesAnswer;
  try {
    got = await conn(hostId).invoke<CopiesAnswer>("gh_copies", { path, commits: [...new Set(trees.map(copyCommit))] });
  } catch {
    // Cut off: asked again once it's back.
    if (!online(getApp(), hostId)) return;
    // No git, or an Observatory from before this.
    got = { asked: false, commits: {} };
  }
  const at = Date.now();
  noteCopies(trees.map((wt) => [copyKey(hostId, wt), keepCopy(allCopies().get(copyKey(hostId, wt)), got.commits[copyCommit(wt)] ?? { pr: null, main: null }, got.asked, at)]));
}

/** Ask every machine that's up about its copies that are due. */
export async function lookAtCopies() {
  if (AppState.currentState !== "active") return;
  const s = getApp();
  const due = new Map<string, { hostId: string; project: string; trees: Worktree[] }>();
  for (const hostId of Object.keys(s.live)) {
    const { world } = liveOf(s, hostId);
    if (!world.loaded || !online(s, hostId)) continue;
    for (const wt of Object.values(world.worktrees)) {
      const key = `${hostId}\n${wt.project_id}`;
      if (!copyCommit(wt) || asking.has(key) || !copyDue(allCopies().get(copyKey(hostId, wt)), Date.now())) continue;
      const of = due.get(key) ?? { hostId, project: wt.project_id, trees: [] };
      of.trees.push(wt);
      due.set(key, of);
    }
  }
  await Promise.all(
    [...due].map(async ([key, d]) => {
      asking.add(key);
      await ask(d.hostId, d.project, d.trees).finally(() => asking.delete(key));
    }),
  );
}

/** Looks now, as machines come up and their checkouts change, as the app
 *  comes back in front, and every half minute. Returns how to stop. */
export function keepCopies(): () => void {
  const seen = () => {
    const s = getApp();
    return Object.keys(s.live).map((h) => [h, online(s, h), liveOf(s, h).world.loaded, liveOf(s, h).world.worktrees] as const);
  };
  const look = () => void lookAtCopies();
  let was = seen();
  const off = subscribe(() => {
    const is = seen();
    if (is.length === was.length && is.every((h, i) => h.every((v, j) => v === was[i][j]))) return;
    was = is;
    look();
  });
  const front = AppState.addEventListener("change", look);
  const timer = setInterval(look, LOOK_MS);
  look();
  return () => {
    off();
    front.remove();
    clearInterval(timer);
  };
}

/** Mount once. */
export const useCopiesPolling = () => useEffect(keepCopies, []);

/** What a machine's checkouts are called, drawn again as that's learned. */
export function useTreeNames(): (hostId: string | null | undefined, wt: Worktree) => string {
  const facts = useSyncExternalStore(onCopies, allCopies, allCopies);
  // A new function when the answers change, for what's worked out from it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((hostId, wt) => treeName(hostId ?? undefined, wt, liveOf(getApp(), hostId).world.agents), [facts]);
}
