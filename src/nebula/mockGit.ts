// The browser preview's git states, one per demo checkout, as git.rs would
// report them. Never loaded in the app.
import type { GitStatus } from "./git";
import { leftGit } from "./mockLeft";
import { storyGit } from "./mockStory";

const now = Date.now();

const clean = {
  branch: "main",
  head: "a1b2c3d",
  upstream: "origin/main",
  upstreamGone: false,
  ahead: 0,
  behind: 0,
  staged: 0,
  unstaged: 0,
  untracked: 0,
  conflicted: 0,
  insertions: 0,
  deletions: 0,
  baseAhead: null,
  lastCommit: { subject: "Initial commit", time: Math.round(now / 1000) - 86_400 },
};

/** A spread of git states: dirty, unpushed, never pushed, behind, clean. */
export function mockGitStatus(worktreeId: string, branch = "main"): GitStatus {
  const base = { ...clean, branch };
  switch (worktreeId) {
    case "w0":
      return {
        ...base,
        ahead: 2,
        behind: 1,
        unstaged: 6,
        untracked: 2,
        insertions: 2,
        deletions: 2,
        lastCommit: { subject: "Accept unicode slugs", time: Math.round(now / 1000) - 3_600 },
      };
    case "w1":
      return { ...base, upstream: "origin/cart-sync", unstaged: 3, untracked: 1, insertions: 142, deletions: 37, baseAhead: 4 };
    case "w2":
      return { ...base, upstream: null, baseAhead: 3 };
    // A checkout with no thread left in it, a file changed and a long run of
    // commits never pushed.
    case "w4":
      return { ...base, upstream: null, untracked: 1, baseAhead: 47 };
    case "wm0":
      return { ...base, behind: 5 };
    case "w3":
      return { ...base, upstream: "origin/search-facets", upstreamGone: true, baseAhead: 2, untracked: 1 };
    case "wm2":
      return { ...base, upstreamGone: true };
    case "wm1":
      return { ...base, staged: 2, unstaged: 2, insertions: 186, deletions: 24 };
    default:
      return leftGit(worktreeId, base) ?? storyGit(worktreeId, base) ?? base;
  }
}
