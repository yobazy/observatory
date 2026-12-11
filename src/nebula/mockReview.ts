// The browser preview's review threads and merge settings for cart-sync's
// PR (mock.ts), as gh_review.rs would attach them. `observatory.previewPr` in
// localStorage picks another state to look at: "pending" (checks running, so
// Merge when ready), "auto-off" (the same in a repo with auto-merge off) or
// "queue" (checks pass, and the base has a merge queue).

const thread = (id: string, path: string, line: number | null, author: string, body: string, isOutdated = false) => ({
  id,
  isResolved: false,
  isOutdated,
  path,
  line,
  originalLine: line ?? 18,
  comments: { nodes: [{ author: { login: author }, body, url: `https://github.com/acme/storefront/pull/128#discussion_${id}` }] },
});

const THREADS = [
  thread("r1", "src/cart/sync.ts", 42, "maya", "This retries forever if the server keeps returning 409. Cap it, and surface the last error?"),
  thread("r2", "src/cart/sync.ts", null, "maya", "Nit: the queue could be a plain array, the Map isn't buying anything here.", true),
  thread("r3", "src/cart/sync.test.ts", 77, "devon", "Can we cover two updates landing in the same tick?"),
  { ...thread("r4", "README.md", 12, "devon", "Thanks for the docs update."), isResolved: true },
];

export function withMockReview(pr: Record<string, unknown>): Record<string, unknown> {
  const scene = typeof localStorage === "undefined" ? null : localStorage.getItem("observatory.previewPr");
  const running = [{ name: "build", status: "COMPLETED", conclusion: "SUCCESS" }, { name: "e2e", status: "IN_PROGRESS" }];
  const passing = [{ name: "build", status: "COMPLETED", conclusion: "SUCCESS" }, { name: "e2e", status: "COMPLETED", conclusion: "SUCCESS" }];
  const changed =
    scene === "pending" || scene === "auto-off"
      ? { statusCheckRollup: running, reviewDecision: "" }
      : scene === "queue"
        ? { statusCheckRollup: passing, reviewDecision: "APPROVED" }
        : {};
  return {
    ...pr,
    headRefOid: "c4f1e2a",
    ...changed,
    review: {
      autoMergeAllowed: scene !== "auto-off",
      pullRequest: { id: "PR_mock128", isInMergeQueue: false, isMergeQueueEnabled: scene === "queue", reviewThreads: { totalCount: THREADS.length, nodes: THREADS } },
    },
  };
}
