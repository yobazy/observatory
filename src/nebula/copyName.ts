// What a checkout on no branch is called, everywhere one is listed: a copy of
// a pull request, of main, or of a commit nothing is known about, in place of
// git's "detached @ 00663e6". Shared with the phone, and pure, so its tests
// run under plain Node. copies.ts asks for the facts.
import { isDetached } from "./branches.ts";
import type { GitState } from "./git";
import { isReview, prAsked, type WorkThread } from "./workItems.ts";

/** What `gh_copies` says a commit is a copy of. */
export interface CopyOf {
  pr: { number: number; /** Null when it was known once and can't be asked now. */ state: "open" | "merged" | "closed" | null } | null;
  /** The main branch's name, when the commit is on it. */
  main: string | null;
}

/** The same, as the app keeps it: when it was asked (ms), and whether GitHub
 *  answered. Until it has, nothing is said about having no pull request. */
export interface CopyFacts extends CopyOf {
  asked: boolean;
  at: number;
}

export interface CopiesAnswer {
  asked: boolean;
  commits: Record<string, CopyOf>;
}

/** The short commit nebula lists it at; "" when it doesn't say. */
export const copyCommit = (wt: { branch: string }) => /^detached @ ([0-9a-f]{7,})/.exec(wt.branch)?.[1] ?? "";

// ---- asking ----

const ASK_AGAIN_MS = 5 * 60_000;

/** Whether to ask about a commit: once merged it stays merged, and the rest
 *  can change. */
export const copyDue = (had: CopyFacts | undefined, now: number) => !had || (had.pr?.state !== "merged" && now - had.at >= ASK_AGAIN_MS);

/** Where a checkout's facts are kept: by its project and commit. */
export const copyKey = (wt: { project_id: string; branch: string }) => `${wt.project_id} ${copyCommit(wt)}`;

/** The copies to ask about now, by project: each is one question. */
export function dueCopies<T extends { project_id: string; branch: string }>(trees: readonly T[], had: Record<string, CopyFacts>, now: number): Map<string, T[]> {
  const due = new Map<string, T[]>();
  for (const wt of trees) if (copyCommit(wt) && copyDue(had[copyKey(wt)], now)) due.set(wt.project_id, [...(due.get(wt.project_id) ?? []), wt]);
  return due;
}

/** What to keep of an answer. When GitHub couldn't be reached, a merged pull
 *  request is still merged, and one that was open may not be any more. */
export function keepCopy(had: CopyFacts | undefined, got: CopyOf, asked: boolean, at: number): CopyFacts {
  if (asked || !had?.pr) return { ...got, asked, at };
  return { pr: had.pr.state === "merged" ? had.pr : { ...had.pr, state: null }, main: got.main, asked, at };
}

// ---- who made it ----

/** A folder named for one pull request: "review-596", "rev621", "test-604". */
const FOLDER = /^(rev|review|reviewer|test|try)[-_]?(?:pr[-_]?)?(\d+)(?![0-9a-z])/i;

/** Who made a copy of pull request `pr`, when something shows it: its folder
 *  is named for a review or a test of that one, or the threads in it were all
 *  started to review it. */
function madeBy(folder: string, threads: readonly WorkThread[], pr: number | null): "reviewer" | "test" | null {
  const named = FOLDER.exec(folder);
  if (named && pr !== null && Number(named[2]) === pr) return /^rev/i.test(named[1]) ? "reviewer" : "test";
  const reviews = (t: WorkThread) => {
    const of = t.recent_prompts.length ? prAsked(t.recent_prompts[0].text) : prAsked(t.name);
    return isReview(t) && of === pr;
  };
  return pr !== null && threads.length > 0 && threads.every(reviews) ? "reviewer" : null;
}

// ---- the name ----

const MADE = { reviewer: "Reviewer’s copy", test: "Test copy" };
const STATE = { open: ", still open", merged: ", merged", closed: ", closed" };

/** A checkout's name in words: "Reviewer’s copy of #596, merged", "Copy of
 *  main", "Copy at 6e20c94, not in a pull request". One on a branch is called
 *  by that. `threads` are the ones in it; `bare` leaves out how its pull
 *  request stands, where the line says that itself. */
export function copyName(wt: { branch: string; path: string; is_main?: boolean }, facts?: Omit<CopyFacts, "at">, threads: readonly WorkThread[] = [], bare = false): string {
  if (!isDetached(wt)) return wt.branch;
  // The project's own checkout, moved off its branch: no copy of anything.
  if (wt.is_main) return `Main checkout${copyCommit(wt) && ` at ${copyCommit(wt)}`}`;
  const folder = wt.path.replace(/\/+$/, "").split("/").pop() ?? "";
  const pr = facts?.pr ?? null;
  const by = madeBy(folder, threads, pr?.number ?? null);
  const made = by ? MADE[by] : "Copy";
  if (pr) return `${made} of #${pr.number}${pr.state && !bare ? STATE[pr.state] : ""}`;
  if (facts?.main) return `${made} of ${facts.main}`;
  const at = copyCommit(wt);
  return `${made}${at ? ` at ${at}` : " on no branch"}${facts?.asked && at ? ", not in a pull request" : ""}`;
}

/** What to say of one on hover, for whoever needs the commit. */
export function copyTitle(wt: { branch: string; path: string }): string {
  const at = copyCommit(wt);
  return at ? `On no branch, at commit ${at}` : isDetached(wt) ? "On no branch" : wt.branch;
}

/** The name of one that a machine's clean up took, from what its log says:
 *  the checkout is gone, so there's nothing left to ask about. */
export function goneName(r: { branch: string; path: string; why: string; threads: readonly { id: string; name: string }[] }): string {
  const n = /^#(\d+) merged/.exec(r.why);
  const threads = r.threads.map((t) => ({ ...t, recent_prompts: [], worktree_id: "", status: "finished" as const, unseen: false, archived: true, status_changed_at: 0 }));
  return copyName(r, { pr: n ? { number: Number(n[1]), state: "merged" } : null, main: null, asked: false }, threads, true);
}

/** What can be in a checkout. */
interface Inside {
  agents: Record<string, { worktree_id: string; archived: boolean }>;
  terminals: Record<string, { worktree_id: string }>;
}

/** Whether a copy is over with: its pull request merged, everything in it is
 *  saved, git still has it at that commit, and no thread or shell is in it.
 *  One closed without merging isn't. */
export function copyFinished(wt: { id: string; branch: string; is_main: boolean }, facts: CopyFacts | undefined, git: GitState | undefined, s: Inside): boolean {
  if (!isDetached(wt) || wt.is_main || facts?.pr?.state !== "merged") return false;
  if (Object.values(s.agents).some((a) => a.worktree_id === wt.id && !a.archived) || Object.values(s.terminals).some((t) => t.worktree_id === wt.id)) return false;
  return !!git && !("error" in git) && !!git.head?.startsWith(copyCommit(wt)) && git.staged + git.unstaged + git.untracked + git.conflicted === 0;
}
