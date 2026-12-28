// Where a piece of work stands (S161), for the one line under its title:
// Building, In review, Fixing, Checks, Merged, Cleared, and a few plain words
// for what's happening there now. Worked out from what the app knows: the
// threads and their status, the pull request, its checks, and the comments and
// verdicts on GitHub. Never from what a thread says it did. What isn't known
// isn't said. Pure, and shared with the phone.
import type { PullRequest } from "./prFold.ts";
import type { AgentStatus } from "./types.ts";

export type WorkStage = "building" | "review" | "fixing" | "checks" | "merged" | "cleared" | "closed";

export const STAGE_LABEL: Record<WorkStage, string> = {
  building: "Building",
  review: "In review",
  fixing: "Fixing",
  checks: "Checks",
  merged: "Merged",
  cleared: "Cleared",
  closed: "Closed",
};

/** The stages in the order work goes through them, for the thread header.
 *  Closed isn't one: it ends the line where it was. */
export const STAGE_ORDER: WorkStage[] = ["building", "review", "fixing", "checks", "merged", "cleared"];

/** `limited`: its label says Limit reached (standing.ts), whatever its status. */
type Thread = { status: AgentStatus; status_changed_at: number; limited?: boolean };

/** What a stage goes by of the pull request. */
export type StagePull = Pick<PullRequest, "number" | "state" | "checks" | "failing" | "conflicts" | "review" | "threads"> &
  Partial<Pick<PullRequest, "autoMerge" | "queued" | "verdict" | "runnerLine" | "committedAt">>;

export interface StageFacts {
  builder: Thread | null;
  /** Its reviewers, the first started first. */
  reviewers: Thread[];
  /** The branch's pull request; null for none, undefined while that isn't known. */
  pr: StagePull | null | undefined;
  /** Files changed there and not committed. */
  dirty?: boolean;
  /** The branch has commits of its own. */
  ahead?: boolean;
  /** Its last commit, ms. */
  committedAt?: number;
  /** Its worktree is gone, or its threads are all put away. */
  cleared?: boolean;
}

export interface StageNow {
  stage: WorkStage;
  /** What's happening there, in a few words; empty when there's nothing sure to add. */
  words: string;
}

const NTH = ["", "", "second ", "third ", "fourth ", "fifth "];
const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** 1 → "next", 2 → "2nd in line". */
export function inLine(n: number): string {
  if (n <= 1) return "next in line";
  const tens = n % 100;
  const end = tens > 10 && tens < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${end} in line`;
}

const awake = (t: Thread | null | undefined) => t?.status === "running" || t?.status === "needs_feedback" || t?.status === "fresh";

/** What a review left to fix, in words, or null when nothing stands. A pass
 *  after it, or a pull request GitHub has as approved, settles it. */
export function found(pr: StagePull): string | null {
  const v = pr.verdict ?? null;
  if (v?.pass === false) return v.problems ? `review found ${some(v.problems, "problem")}` : "review found problems";
  if (pr.review === "changes") return "review asked for changes";
  if (v?.pass || pr.review === "approved" || !pr.threads?.length) return null;
  return `review left ${some(pr.threads.length, "comment")}`;
}

/** Whether the work was passed as it is now: a pass older than its last commit
 *  is of something else. Null when it isn't known when that was. */
function passed(pr: StagePull, committed: number | undefined): boolean | null {
  if (pr.review === "approved") return true;
  if (pr.verdict?.pass !== true) return false;
  return committed === undefined ? null : committed <= pr.verdict.at;
}

/** Where the work stands, or null when the app doesn't know enough to say
 *  (a branch with no pull request and nobody building on it). */
export function stageOf(f: StageFacts): StageNow | null {
  const { pr, builder } = f;
  const last = f.reviewers[f.reviewers.length - 1];
  const building = builder?.status === "running" && !builder.limited;
  if (pr?.state === "merged") return { stage: f.cleared ? "cleared" : "merged", words: `#${pr.number}` };
  if (pr?.state === "closed") return { stage: "closed", words: `#${pr.number} closed without merging` };

  if (last?.limited && !(pr?.verdict && pr.verdict.at >= last.status_changed_at)) return { stage: "review", words: "its reviewer is at a usage limit" };
  if (awake(last) && !last?.limited) {
    if (last!.status === "needs_feedback") return { stage: "review", words: "its reviewer is waiting on you" };
    if (last!.status === "fresh") return { stage: "review", words: "a reviewer is starting" };
    return { stage: "review", words: f.reviewers.length > 1 ? `${NTH[f.reviewers.length] ?? ""}review under way` : "a reviewer is reading it" };
  }
  if (last && (last.status === "disconnected" || last.status === "terminated") && !(pr?.verdict && pr.verdict.at >= last.status_changed_at))
    return { stage: "review", words: last.status === "disconnected" ? "its reviewer was cut off" : "its reviewer stopped with an error" };

  if (!pr) return building && (f.dirty || f.ahead || last) ? { stage: "building", words: "" } : null;

  // GitHub's word on its last commit, or this checkout's when that's later.
  const committed = pr.committedAt === undefined && f.committedAt === undefined ? undefined : Math.max(pr.committedAt ?? 0, f.committedAt ?? 0);
  const left = found(pr);
  if (left) {
    if (building) return { stage: "fixing", words: `${left}, fixing` };
    // Committed since: whether that settles it is the next review's to say.
    const since = pr.verdict?.pass === false && (committed ?? 0) > pr.verdict.at;
    return { stage: "review", words: since ? "changed since its review" : left };
  }
  if (building && (pr.state === "draft" || f.dirty)) return { stage: "building", words: `#${pr.number} ${pr.state}` };
  if (pr.conflicts) return { stage: "checks", words: "has conflicts to settle" };
  if (pr.checks === "failing") return { stage: "checks", words: pr.failing.length === 1 ? `${pr.failing[0]} failing` : pr.failing.length ? `${pr.failing.length} checks failing` : "failing" };
  if (pr.checks === "pending") {
    const line = pr.runnerLine;
    return { stage: "checks", words: line === undefined || line === null ? "running" : `waiting for the check runner${line > 0 ? `, ${inLine(line)}` : ""}` };
  }
  if (pr.queued) return { stage: "checks", words: "in the merge queue" };
  const green = pr.checks === "passing";
  const ok = passed(pr, committed);
  if (pr.verdict?.pass && ok === false && !building) return { stage: "review", words: "changed since its review" };
  if (ok === null && green && pr.state !== "draft") return { stage: "checks", words: "all pass" };
  if (ok && pr.state !== "draft") return green ? { stage: "checks", words: "all pass, ready to merge" } : { stage: "review", words: "passed, ready to merge" };
  if (building) return { stage: "building", words: `#${pr.number} ${pr.state}` };
  if (pr.state === "draft") return { stage: "building", words: `#${pr.number} draft, nobody on it now` };
  if (f.reviewers.length) return { stage: "review", words: ok ? "passed" : pr.verdict === null ? "review finished, no verdict on the PR" : "review finished" };
  return { stage: "review", words: green ? "checks pass, not reviewed yet" : "not reviewed yet" };
}
