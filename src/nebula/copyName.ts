// What a checkout on no branch is called, everywhere one is listed: a copy of
// a pull request, of main, or of a commit nothing is known about, in place of
// git's "detached @ 00663e6". Pure, so its tests run under plain Node.
import { isDetached } from "./branches.ts";

/** What's known about the commit a copy is on. */
export interface CopyFacts {
  /** The pull request the commit belongs to. */
  pr: { number: number; state: "open" | "draft" | "merged" | "closed" } | null;
  /** Whether GitHub answered. Until it has, nothing is said about pull requests. */
  asked: boolean;
  /** The main branch's name, when the commit is on it. */
  main: string | null;
  /** Who made it, when something shows that. */
  by: "reviewer" | "test" | null;
}

const MADE = { reviewer: "Reviewer’s copy", test: "Test copy" };
const STATE = { open: "still open", draft: "still open", merged: "merged", closed: "closed" };

/** The short commit nebula lists it at; "" when it doesn't say. */
export const copyCommit = (wt: { branch: string }) => (isDetached(wt) ? (/^detached @ ([0-9a-f]+)/.exec(wt.branch)?.[1] ?? "") : "");

export function copyName(wt: { branch: string }, facts?: CopyFacts): string {
  const made = (facts?.by && MADE[facts.by]) || "Copy";
  if (facts?.pr) return `${made} of #${facts.pr.number}, ${STATE[facts.pr.state]}`;
  if (facts?.main) return `${made} of ${facts.main}`;
  const at = copyCommit(wt);
  return `${made}${at ? ` at ${at}` : " on no branch"}${facts?.asked ? ", not in a pull request" : ""}`;
}

/** Its pull request merged, so it was for something that's over. */
export const copyFinished = (facts?: CopyFacts) => facts?.pr?.state === "merged";
