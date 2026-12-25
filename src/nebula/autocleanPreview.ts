// Two machines' clean up for the browser mock, which has no machine to ask:
// this one with a match for each rule, and pc on an Observatory from before
// the rules. Applying a change there keeps it until the page reloads.
import type { AutocleanState } from "./autocleanNote";
import type { CleanMatch } from "./autocleanRules.ts";

const DAY = 24 * 60 * 60_000;
const match = (branch: string, days: number, over: Partial<CleanMatch> = {}): CleanMatch => ({
  worktree: `mock-${branch}`,
  path: `/Users/me/code/storefront-worktrees/${branch}`,
  branch,
  project: "storefront",
  head: "c1",
  merged: false,
  unchanged: false,
  quiet: Date.now() - days * DAY,
  ...over,
});

export const previewMachines = (): Record<string, AutocleanState> => ({
  "": {
    on: true,
    runner: "app",
    rules: { merged: true, unchanged: false, idleDays: null },
    looked: 1,
    matches: [
      match("try-new-checkout", 3, { unchanged: true }),
      match("ideas-for-search", 12, { unchanged: true }),
      match("price-rounding", 41),
    ],
    kept: [],
    log: [{ at: Date.now() - DAY, worktree: "mock-gone", path: "/x/cart-totals", branch: "cart-totals", project: "storefront", why: "#48 merged", threads: [], note: null }],
  },
  pc: { on: true, runner: "serve", kept: [], log: [] },
});
