// A pull request as gh's `pr view --json` gives it (gh.rs), folded to what
// the apps show: its state, its checks folded the way `gh pr checks` folds
// them (as the TUI does), the failed ones' names, conflicts and the review.
// Pure, so the phone (S96's Progress strip) folds it the same way; prs.ts
// polls it on the desktop.
import type { FailedCheck } from "./prPanel.ts";
import { foldReview, type PrReviewState } from "./prReview.ts";

export type Checks = "none" | "passing" | "pending" | "failing";

export interface PullRequest extends PrReviewState {
  number: number;
  url: string;
  /** The commit the PR's branch pointed at on GitHub. */
  headOid: string;
  /** The commit checked out, when it's that branch rebased with its work
   *  unchanged (git.rs); only asked of a merged PR. */
  rebasedHead?: string;
  title: string;
  /** Its branch, and the one it merges into; "" when gh didn't say. */
  head?: string;
  base?: string;
  /** Its branch is in another repository (a fork); undefined when gh didn't say. */
  fork?: boolean;
  state: "open" | "draft" | "merged" | "closed";
  checks: Checks;
  successfulCheck?: boolean;
  /** Names of the checks that failed, for the Fix CI prompt. */
  failing: string[];
  /** The same checks with where to read about them (the PR panel's logs). */
  failedChecks: FailedCheck[];
  conflicts: boolean;
  review: "approved" | "changes" | "required" | null;
  /** Lines it adds and removes, when gh said. */
  added?: number;
  removed?: number;
  /** When it was merged, ms; unset when it isn't, or the machine asked doesn't say. */
  mergedAt?: number;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** One check's word: a check run's conclusion once completed, its status
 *  until then; a commit status carries a `state` instead. */
function checkWord(c: Record<string, unknown>): string {
  if ("state" in c) return str(c.state);
  return str(c.status) === "COMPLETED" ? str(c.conclusion) : str(c.status);
}

const FAILED = new Set(["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export function foldPr(v: Record<string, unknown>): PullRequest {
  const rollup = Array.isArray(v.statusCheckRollup) ? (v.statusCheckRollup as Record<string, unknown>[]) : [];
  let checks: Checks = "none";
  const failing: string[] = [];
  const failedChecks: FailedCheck[] = [];
  for (const c of rollup) {
    const word = checkWord(c);
    if (FAILED.has(word)) {
      failing.push(str(c.name) || str(c.context) || "a check");
      failedChecks.push({ name: failing[failing.length - 1], url: str(c.detailsUrl) || str(c.targetUrl) });
    }
    else if (!PASSED.has(word)) checks = "pending";
    else if (checks === "none") checks = "passing";
  }
  if (failing.length) checks = "failing";
  const state = str(v.state);
  const decision = str(v.reviewDecision);
  const merged = Date.parse(str(v.mergedAt));
  return {
    ...(rollup.some(c => checkWord(c) === "SUCCESS") ? { successfulCheck: true } : {}),
    number: Number(v.number) || 0,
    headOid: str(v.headRefOid),
    rebasedHead: str(v.rebasedHead) || undefined,
    url: str(v.url),
    title: str(v.title),
    head: str(v.headRefName),
    base: str(v.baseRefName),
    fork: typeof v.isCrossRepository === "boolean" ? v.isCrossRepository : undefined,
    state: state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : v.isDraft ? "draft" : "open",
    checks,
    failing,
    failedChecks,
    conflicts: str(v.mergeable) === "CONFLICTING",
    review:
      decision === "APPROVED" ? "approved" : decision === "CHANGES_REQUESTED" ? "changes" : decision === "REVIEW_REQUIRED" ? "required" : null,
    ...foldReview(v),
    ...(typeof v.additions === "number" ? { added: v.additions, removed: Number(v.deletions) || 0 } : {}),
    ...(Number.isFinite(merged) ? { mergedAt: merged } : {}),
  };
}
