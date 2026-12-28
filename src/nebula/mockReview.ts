// The browser preview's review threads and merge settings for cart-sync's
// PR (mock.ts), as gh/review.rs would attach them, and what gh/panel.rs would
// read for its PR panel: the threads with their code and authors (one a
// review bot's), and the failed e2e job's log, timestamps and colours and
// all. `observatory.previewPr` in localStorage picks another state to look
// at: "pending" (checks running, so Merge when ready), "auto-off" (the same
// in a repo with auto-merge off) or "queue" (checks pass, and the base has a
// merge queue).
import { filmPanel } from "./mockFilm";

const HUNK = `@@ -30,9 +30,15 @@ export class CartSync {
   private queue = new Map<string, Update>();

   async flush() {
-    for (const u of this.queue.values()) await this.send(u);
+    for (const u of this.queue.values()) {
+      while (true) {
+        const r = await this.send(u);
+        if (r.status !== 409) break;
+      }
+    }
   }`;

const REPORT = `**Potential issue:** the retry loop has no exit when \`send\` throws, and no backoff between attempts.

| Status | Now | Should |
| --- | --- | --- |
| 409 | tries again at once | waits, then tries again |
| 5xx | throws | tries three times |

![Retries over time](https://example.com/retries.png)

<details>
<summary>Suggested change</summary>

\`\`\`ts
for (let i = 0; i < 3; i++) await this.trySend(u, i);
\`\`\`

</details>`;

const thread = (id: string, path: string, line: number | null, author: string, body: string, isOutdated = false, bot = false) => ({
  id,
  isResolved: false,
  isOutdated,
  path,
  line,
  originalLine: line ?? 18,
  hunk: { nodes: [{ diffHunk: path.endsWith(".test.ts") ? "@@ -70,4 +70,8 @@\n   it(\"applies one update\", async () => {\n+    await sync.push(a);\n+    expect(server.calls).toBe(1);\n   });" : HUNK }] },
  comments: {
    nodes: [
      {
        author: { __typename: bot ? "Bot" : "User", login: author },
        body,
        url: `https://github.com/acme/storefront/pull/128#discussion_${id}`,
        createdAt: "2026-12-12T09:14:03Z",
      },
    ],
  },
});

const THREADS = [
  thread("r1", "src/cart/sync.ts", 42, "maya", "This retries forever if the server keeps returning 409. Cap it, and surface the last error?"),
  thread("r2", "src/cart/sync.ts", null, "maya", "Nit: the queue could be a plain array, the Map isn't buying anything here.", true),
  thread("r3", "src/cart/sync.test.ts", 77, "devon", "Can we cover two updates landing in the same tick?"),
  thread("r5", "src/cart/sync.ts", 38, "coderabbitai", REPORT, false, true),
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

/** gh_pr_threads' answer: every thread, resolved ones too. */
export function mockPanelThreads(): Record<string, unknown> {
  return filmPanel() ?? { pullRequest: { reviewThreads: { nodes: THREADS } } };
}

/** A reply from the Reply box, kept for the rest of the preview. */
export function mockReply(id: string, body: string) {
  const t = THREADS.find((t) => t.id === id);
  t?.comments.nodes.push({ author: { __typename: "User", login: "you" }, body, url: "", createdAt: new Date().toISOString() });
}

/** Resolve marks it so on GitHub; the next read leaves it out. */
export function mockResolve(id: string) {
  const t = THREADS.find((t) => t.id === id);
  if (t) t.isResolved = true;
}

/** `gh run view --job … --log-failed` for the e2e job: job and step
 *  columns, the runner's timestamps, colour codes and group markers. */
export function mockRunLog(): string {
  const at = (s: number) => `2026-12-12T10:41:${String(s).padStart(2, "0")}.0000000Z`;
  const rows = [
    "﻿##[group]Run npx playwright test",
    "npx playwright test",
    "##[endgroup]",
    "Running 24 tests using 2 workers",
    ...Array.from({ length: 23 }, (_, i) => `  \x1b[32m✓\x1b[39m  ${i + 1} [chromium] › cart.spec.ts:${(i + 1) * 9}:5 › cart case ${i + 1} \x1b[2m(1.${i % 10}s)\x1b[22m`),
    `  \x1b[31m✘\x1b[39m  24 [chromium] › cart.spec.ts:214:5 › \x1b[1mtwo updates in one tick\x1b[22m (2.4s)`,
    "",
    "  1) [chromium] › cart.spec.ts:214:5 › two updates in one tick",
    "",
    "    Error: expect(received).toBe(expected) // Object.is equality",
    "",
    "    Expected: \x1b[32m2\x1b[39m",
    "    Received: \x1b[31m1\x1b[39m",
    "",
    "      212 |     await sync.push(a);",
    "      213 |     await sync.push(b);",
    "    > 214 |     expect(server.calls).toBe(2);",
    "          |                          ^",
    "",
    "  \x1b[31m1 failed\x1b[39m",
    "  \x1b[32m23 passed\x1b[39m (31.2s)",
    "##[error]Process completed with exit code 1.",
  ];
  return rows.map((r, i) => `e2e\tRun tests\t${at(Math.min(59, i))} ${r}`).join("\n") + "\n";
}
