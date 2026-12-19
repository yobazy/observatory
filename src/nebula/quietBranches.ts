// What the narrow river list leaves out of the way: which branches have
// nothing left to do on them, so they fold under one line (QuietBranches.tsx),
// and a moment's made-up branch name as the time it was marked. Pure, so its
// tests run under Node.
import { holdsPrWork } from "./autoclean.ts";
import type { GitState } from "./git";
import type { PrState } from "./prs";

/** Whether everything in a checkout is in main or in its merged pull request,
 *  with nothing uncommitted or unpushed. A deleted remote branch, a closed
 *  pull request or no branch at all doesn't say its commits landed. Anything
 *  not known yet, or that git can't say, counts as something: it stays in
 *  sight. */
export function nothingLeft(wt: { is_main: boolean }, git: GitState | undefined, pr: PrState | undefined): boolean {
  if (wt.is_main || !git || "error" in git) return false;
  if (git.staged + git.unstaged + git.untracked + git.conflicted > 0) return false;
  if (git.ahead > 0 && !git.upstreamGone) return false;
  if (pr?.kind === "found") {
    if (pr.pr.state === "open" || pr.pr.state === "draft") return false;
    if (pr.pr.state === "merged" && holdsPrWork(pr.pr, git.head)) return true;
  }
  return git.baseAhead === 0;
}

const MOMENT = /^moment-(\d{4})-(\d\d)-(\d\d)t(\d\d)-(\d\d)-(\d\d)-(\d{3})z$/;

/** A branch's name as the narrow list shows it: a moment task's is the UTC
 *  time it was marked, so it reads "Moment Dec 18, 3:49 AM" in your time;
 *  any other is its own name. */
export function branchLabel(branch: string, timeZone?: string): string {
  const m = MOMENT.exec(branch);
  if (!m) return branch;
  const at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`);
  if (Number.isNaN(at.getTime())) return branch;
  const day = at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone });
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone }).replace(/\s/g, " ");
  return `Moment ${day}, ${time}`;
}
