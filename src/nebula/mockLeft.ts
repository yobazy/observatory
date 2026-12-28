// The browser preview's stalled and left-over worktrees, for storefront's
// desk (S159): a thread cut off before its first commit, a checkout on no
// branch with commits of its own, and one whose PR merged. Never loaded in
// the app.
import type { CopiesAnswer } from "./copyName.ts";
import type { GitStatus } from "./git";
import type { Worktree } from "./types";

const tree = (id: string, folder: string, branch: string, sort_order: number): Worktree => ({ id, project_id: "p0", path: `/Users/dev/code/storefront-worktrees/${folder}`, branch, is_main: false, sort_order });

/** storefront's worktrees past its first. */
export const LEFT_TREES: Worktree[] = [
  tree("w2", "stripe-webhooks", "stripe-webhooks", 2),
  tree("w3", "search-facets", "search-facets", 3),
  tree("w4", "checkout-motion", "dev/checkout-motion", 4),
  tree("w5", "gift-cards", "gift-cards", 5),
  tree("w6", "review-119", "detached @ 9e41c07", 6),
  tree("w7", "size-guide", "size-guide", 7),
];

export function leftPr(worktreeId: string) {
  if (worktreeId !== "w7") return { kind: "none" as const };
  const url = "https://github.com/acme/storefront/pull/117";
  return { kind: "found" as const, pr: { number: 117, url, title: "Size guide", state: "MERGED", isDraft: false, mergeable: "MERGEABLE", headRefOid: "a1b2c3d", reviewDecision: "APPROVED", statusCheckRollup: [] } };
}

export function leftGit(worktreeId: string, base: GitStatus): GitStatus | null {
  if (worktreeId === "w5") return { ...base, upstream: null, baseAhead: 0 };
  if (worktreeId === "w6") return { ...base, branch: null, upstream: null, baseAhead: 3 };
  return worktreeId === "w7" ? { ...base, upstreamGone: true, baseAhead: 2 } : null;
}

/** What `gh_copies` would say of these commits. */
export function leftCopies(commits: string[]): CopiesAnswer {
  return { asked: true, commits: Object.fromEntries(commits.map((c) => [c, { pr: c === "9e41c07" ? { number: 119, state: "open" as const } : null, main: null }])) };
}
