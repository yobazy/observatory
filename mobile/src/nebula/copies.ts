// Asks each machine what its checkouts on no branch are copies of, one
// question to a project for all that are on screen, and keeps the answers
// (copyFacts.ts), as the desktop does (src/nebula/copies.ts).
import { useEffect, useSyncExternalStore } from "react";
import { copyCommit, copyDue, keepCopy, type CopiesAnswer } from "@shared/nebula/copyName";
import type { Worktree } from "@shared/nebula/types";
import { conn } from "./client";
import { allCopies, copyKey, noteCopies, onCopies, treeName } from "./copyFacts";
import { getApp, liveOf, online } from "./store";

/** Rows drawn together are asked about together. */
const GATHER_MS = 80;
const wanted = new Map<string, { hostId: string; wt: Worktree }>();
const asking = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function want(hostId: string, trees: readonly Worktree[]) {
  for (const wt of trees) {
    const key = copyKey(hostId, wt);
    if (copyCommit(wt) && !asking.has(key) && copyDue(allCopies().get(key), Date.now())) wanted.set(key, { hostId, wt });
  }
  if (wanted.size) timer ??= setTimeout(flush, GATHER_MS);
}

function flush() {
  timer = null;
  const groups = new Map<string, { hostId: string; trees: Worktree[] }>();
  for (const { hostId, wt } of wanted.values()) {
    const g = `${hostId}\n${wt.project_id}`;
    groups.set(g, { hostId, trees: [...(groups.get(g)?.trees ?? []), wt] });
  }
  wanted.clear();
  for (const { hostId, trees } of groups.values()) if (online(getApp(), hostId)) void ask(hostId, trees);
}

async function ask(hostId: string, trees: Worktree[]) {
  const keys = trees.map((wt) => copyKey(hostId, wt));
  keys.forEach((k) => asking.add(k));
  const path = liveOf(getApp(), hostId).world.projects[trees[0].project_id]?.repo_path ?? trees[0].path;
  let got: CopiesAnswer;
  try {
    got = await conn(hostId).invoke<CopiesAnswer>("gh_copies", { path, commits: [...new Set(trees.map(copyCommit))] });
  } catch {
    // Out of reach, or an Observatory from before this.
    got = { asked: false, commits: {} };
  }
  keys.forEach((k) => asking.delete(k));
  const at = Date.now();
  noteCopies(trees.map((wt, i) => [keys[i], keepCopy(allCopies().get(keys[i]), got.commits[copyCommit(wt)] ?? { pr: null, main: null }, got.asked, at)]));
}

/** What these checkouts are called, asked for while they're shown. */
export function useTreeNames(hostId: string | null | undefined, trees: readonly (Worktree | null | undefined)[]): (wt: Worktree) => string {
  useSyncExternalStore(onCopies, allCopies);
  const copies = trees.filter((t): t is Worktree => !!t && !!copyCommit(t));
  const key = copies.map((t) => t.id + t.branch).join();
  useEffect(() => {
    if (hostId && copies.length) want(hostId, copies);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, key]);
  return (wt) => treeName(hostId ?? undefined, wt, liveOf(getApp(), hostId).world.agents);
}
