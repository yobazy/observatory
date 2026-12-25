// What each checkout on no branch is a copy of, asked and kept: one question
// to GitHub per project for all the commits it hasn't settled (gh/copies.rs),
// every few minutes while any is unsettled, and none at all once each one's
// pull request has merged. copyName.ts puts it in words; `treeName` is what
// the lists call a checkout.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isDetached } from "./branches";
import { isPreview } from "./client";
import { copyCommit, copyFinished, copyKey, copyName, dueCopies, keepCopy, type CopiesAnswer, type CopyFacts } from "./copyName.ts";
import { getState, setState, subscribe, type State } from "./store";
import type { Worktree } from "./types";

type Kept = Pick<State, "copies" | "agents">;

const factsOf = (s: Kept, wt: Worktree): CopyFacts | undefined => s.copies[copyKey(wt)];

/** What the app calls a checkout: its branch, or, on no branch, what it's a
 *  copy of. */
export function treeName(wt: Worktree, s: Kept = getState()): string {
  if (!isDetached(wt)) return wt.branch;
  return copyName(wt, factsOf(s, wt), Object.values(s.agents).filter((a) => a.worktree_id === wt.id));
}

/** A checkout under that name, for lists made from its `branch`. */
export const named = (wt: Worktree): Worktree => (isDetached(wt) ? { ...wt, branch: treeName(wt) } : wt);

/** The name of a checkout that may be gone. */
export const nameIn = (wt: Worktree | undefined): string | undefined => wt && treeName(wt);

/** What a checkout is on now, as git has it: one on a branch can be off it
 *  for a while, as in a rebase, before nebula lists it so. */
export function headName(wt: Worktree, g: { branch: string | null; head: string | null }): string {
  return g.branch ?? treeName(isDetached(wt) || !g.head ? wt : { ...wt, branch: `detached @ ${g.head.slice(0, 7)}` });
}

/** Whether a copy is over with, and can be folded away. */
export function finishedCopy(s: State, wt: Worktree): boolean {
  if (!isDetached(wt)) return false;
  const threads = Object.values(s.agents).filter((a) => a.worktree_id === wt.id && !a.archived).length;
  const shells = Object.values(s.terminals).filter((t) => t.worktree_id === wt.id).length;
  return copyFinished(wt, factsOf(s, wt), s.git[wt.id], threads + shells);
}

/** Whether its commits are news no more: its pull request merged or closed. */
export const copySettled = (s: Kept, wt: Worktree): boolean => isDetached(wt) && ["merged", "closed"].includes(factsOf(s, wt)?.pr?.state ?? "");

const inFlight = new Set<string>();

async function ask(project: string, trees: Worktree[]) {
  const commits = [...new Set(trees.map(copyCommit))];
  let got: CopiesAnswer;
  try {
    got = isPreview() ? (await import("./mockLeft")).leftCopies(commits) : await invoke<CopiesAnswer>("gh_copies", { path: getState().projects[project]?.repo_path ?? trees[0].path, commits });
  } catch {
    // No git, or a machine whose Observatory is from before this.
    got = { asked: false, commits: {} };
  }
  const at = Date.now();
  setState((s) => ({
    copies: { ...s.copies, ...Object.fromEntries(trees.map((wt) => [copyKey(wt), keepCopy(s.copies[copyKey(wt)], got.commits[copyCommit(wt)] ?? { pr: null, main: null }, got.asked, at)])) },
  }));
}

/** Ask about the copies that are due, a question to each project. */
export async function refreshCopies() {
  const s = getState();
  const trees = Object.values(s.worktrees).filter((wt) => !inFlight.has(wt.project_id));
  const due = dueCopies(trees, s.copies, Date.now());
  await Promise.all(
    [...due].map(async ([project, trees]) => {
      inFlight.add(project);
      await ask(project, trees).finally(() => inFlight.delete(project));
    }),
  );
}

const LOOK_MS = 30_000;

/** Mount once: keeps `state.copies` current. */
export function useCopiesPolling() {
  useEffect(() => {
    const look = () => void (document.hidden || refreshCopies());
    let seen = getState().worktrees;
    const off = subscribe(() => {
      const { worktrees } = getState();
      if (worktrees === seen) return;
      seen = worktrees;
      look();
    });
    const timer = setInterval(look, LOOK_MS);
    look();
    return () => {
      off();
      clearInterval(timer);
    };
  }, []);
}
