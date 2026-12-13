// The pull request on each worktree's branch, from the GitHub CLI (gh.rs),
// polled like git state but slower: it's a network call. Checks are folded
// the way `gh pr checks` folds them, as the TUI does.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview, onAgentStatus, request } from "./client";
import { cleanable } from "./autoclean";
import { runArchive } from "./workspaceHooks";
import { flash, getState, projectWorktrees, setState, subscribe } from "./store";
import type { Worktree } from "./types";
import { NEEDS_YOU_REASONS } from "./needsYouWhy";
import { handToBranch } from "./queue";
import type { FailedCheck } from "./prPanel";
import { foldReview, queueBy, readHandoffs, reviewPrompt, writeHandoff, type PrReviewState, type ReviewHandoff, type ReviewThread } from "./prReview";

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
  state: "open" | "draft" | "merged" | "closed";
  checks: Checks;
  /** Names of the checks that failed, for the Fix CI prompt. */
  failing: string[];
  /** The same checks with where to read about them (the PR panel's logs). */
  failedChecks: FailedCheck[];
  conflicts: boolean;
  review: "approved" | "changes" | "required" | null;
}

export type PrState =
  | { kind: "found"; pr: PullRequest; at: number }
  | { kind: "none"; at: number }
  | { kind: "unavailable"; reason: string; at: number };

type Lookup =
  | { kind: "found"; pr: Record<string, unknown> }
  | { kind: "none" }
  | { kind: "unavailable"; reason: string };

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
  return {
    number: Number(v.number) || 0,
    headOid: str(v.headRefOid),
    rebasedHead: str(v.rebasedHead) || undefined,
    url: str(v.url),
    title: str(v.title),
    state: state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : v.isDraft ? "draft" : "open",
    checks,
    failing,
    failedChecks,
    conflicts: str(v.mergeable) === "CONFLICTING",
    review:
      decision === "APPROVED" ? "approved" : decision === "CHANGES_REQUESTED" ? "changes" : decision === "REVIEW_REQUIRED" ? "required" : null,
    ...foldReview(v),
  };
}

async function lookup(wt: Worktree): Promise<PrState> {
  const at = Date.now();
  try {
    const r: Lookup = isPreview()
      ? (await import("./mock")).mockPr(wt.id)
      : await invoke<Lookup>("gh_pr", { path: wt.path });
    if (r.kind === "found") return { kind: "found", pr: foldPr(r.pr), at };
    if (r.kind === "none") return { kind: "none", at };
    return { kind: "unavailable", reason: r.reason, at };
  } catch (e) {
    return { kind: "unavailable", reason: String(e), at };
  }
}

const inFlight = new Set<string>();
/** gh processes at once: each is a network round trip, and a project with
 *  a dozen worktrees shouldn't fork a dozen. */
const MAX_PARALLEL = 3;
/** How often to re-ask about a PR that's done (merged or closed) or a
 *  checkout gh can't answer for (no GitHub remote, signed out). */
const SETTLED_MS = 30 * 60_000;

function settled(p: PrState | undefined): boolean {
  return p?.kind === "unavailable" || (p?.kind === "found" && (p.pr.state === "merged" || p.pr.state === "closed"));
}

/** Look up these worktrees' PRs; ones asked about within `minAge` are
 *  skipped, and settled ones within half an hour unless `minAge` is 0 (an
 *  explicit refresh). */
export async function refreshPrs(ids: string[], minAge = 0) {
  const s = getState();
  const now = Date.now();
  const todo = ids.filter((id) => {
    const wt = s.worktrees[id];
    // The main checkout's branch is the base PRs merge into, not one.
    if (!wt || wt.is_main || inFlight.has(id)) return false;
    const prev = s.prs[id];
    const age = minAge > 0 && settled(prev) ? Math.max(minAge, SETTLED_MS) : minAge;
    return !prev || now - prev.at >= age;
  });
  if (!todo.length) return;
  todo.forEach((id) => inFlight.add(id));
  const queue = [...todo];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const wt = getState().worktrees[id];
      const result = wt ? await lookup(wt) : null;
      inFlight.delete(id);
      if (result) setState((st) => ({ prs: { ...st.prs, [id!]: result } }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, todo.length) }, worker));
}

const FAST_MS = 60_000;
const SLOW_MS = 5 * 60_000;

/** Mount once: keeps `state.prs` current — the selected project's branches
 *  every minute while the window is in front, the rest every five, and a
 *  branch soon after its git state moves (a push lands, a merge deletes it). */
export function usePrPolling() {
  useEffect(() => {
    const selected = () => {
      const s = getState();
      return s.selectedProject ? projectWorktrees(s, s.selectedProject).map((w) => w.id) : [];
    };
    const tick = setInterval(() => {
      autoClean();
      void import("./cleanupRunner").then((m) => m.runCleanup());
      if (document.hidden) return;
      if (document.hasFocus()) void refreshPrs(selected(), FAST_MS - 5_000);
      void refreshPrs(Object.keys(getState().worktrees), SLOW_MS);
    }, 15_000);
    const offStatus = onAgentStatus((a) => {
      if (a.status === "finished") void refreshPrs([a.worktree_id], 10_000);
    });
    // A push or a merge shows in git first: ahead drops, or the upstream goes.
    let git = getState().git;
    let project: string | null = null;
    const offStore = subscribe(() => {
      const s = getState();
      if (s.git !== git) {
        const moved = Object.keys(s.git).filter((id) => {
          const a = git[id];
          const b = s.git[id];
          if (!a || !b || "error" in a || "error" in b) return false;
          return a.ahead !== b.ahead || a.upstream !== b.upstream || a.upstreamGone !== b.upstreamGone;
        });
        git = s.git;
        if (moved.length) void refreshPrs(moved, 5_000);
      }
      if (s.selectedProject !== project) {
        project = s.selectedProject;
        void refreshPrs(selected(), FAST_MS);
      }
    });
    return () => {
      clearInterval(tick);
      offStatus();
      offStore();
    };
  }, []);
}

/** Open a PR for the branch: titled from its commits, or with `text` (a
 *  draft you edited, DraftDialog.tsx). */
export async function createPr(wt: Worktree, draft = false, text?: { title: string; body: string }): Promise<string> {
  const url = isPreview()
    ? `https://github.com/acme/${wt.branch}/pull/42`
    : await invoke<string>("gh_pr_create", { path: wt.path, draft, title: text?.title ?? null, body: text?.body ?? null });
  void refreshPrs([wt.id]);
  return url;
}

/** Merge the PR as its repo allows (squash first), only if GitHub still has
 *  it at the commit this app last saw. Resolves with the method used. */
export async function mergePr(wt: Worktree, pr: PullRequest): Promise<string> {
  if (isPreview()) {
    setState((s) => ({ prs: { ...s.prs, [wt.id]: { kind: "found", pr: { ...pr, state: "merged" }, at: Date.now() } } }));
    return "squash";
  }
  const how = await invoke<string>("gh_pr_merge", { path: wt.path, number: pr.number, head: pr.headOid });
  await refreshPrs([wt.id]);
  return how;
}

/** Take a draft PR out of draft, so it's ready for review (and for a
 *  reviewer that only picks up ready ones). */
export async function readyPr(wt: Worktree, pr: PullRequest): Promise<void> {
  if (isPreview()) {
    setState((s) => ({ prs: { ...s.prs, [wt.id]: { kind: "found", pr: { ...pr, state: "open" }, at: Date.now() } } }));
    return;
  }
  await invoke("gh_pr_ready", { path: wt.path, number: pr.number });
  await refreshPrs([wt.id]);
}

/** In the preview, put a changed copy of the PR in place of a GitHub call. */
function previewPr(wt: Worktree, pr: PullRequest, change: Partial<PullRequest>) {
  setState((s) => ({ prs: { ...s.prs, [wt.id]: { kind: "found", pr: { ...pr, ...change }, at: Date.now() } } }));
}

/** Have GitHub merge the PR once its checks pass (or add it to the merge
 *  queue), as long as its branch is still at the commit this app last saw.
 *  Outside a queue it never merges at once: where GitHub has nothing to
 *  wait for, it fails saying so, and the line is read again either way.
 *  Resolves with the method. */
export async function autoMergePr(wt: Worktree, pr: PullRequest): Promise<string> {
  if (isPreview()) {
    previewPr(wt, pr, pr.mergeQueue ? { queued: true } : { autoMerge: true });
    return "squash";
  }
  const by = queueBy(pr);
  try {
    return by === "enqueue"
      ? await invoke<string>("gh_pr_enqueue", { path: wt.path, url: pr.url, id: pr.nodeId, head: pr.headOid })
      : await invoke<string>("gh_pr_auto_merge", { path: wt.path, url: pr.url, number: pr.number, id: pr.nodeId || null, head: pr.headOid, queue: by === "auto" });
  } finally {
    await refreshPrs([wt.id]);
  }
}

/** Stop the PR merging on its own: out of the merge queue, or auto-merge off. */
export async function cancelAutoMerge(wt: Worktree, pr: PullRequest): Promise<void> {
  if (isPreview()) return previewPr(wt, pr, { autoMerge: false, queued: false });
  await invoke("gh_pr_cancel_merge", { path: wt.path, url: pr.url, number: pr.number, queued: pr.queued ? pr.nodeId : null });
  await refreshPrs([wt.id]);
}

/** The last Address review on this worktree, if it's still remembered. */
export function reviewHandoff(worktreeId: string): ReviewHandoff | undefined {
  return readHandoffs(localStorage)[worktreeId];
}

/** Hand the PR's open review threads to the agent on its branch, and
 *  remember which went and where the branch was, for Mark resolved. */
export async function addressReview(wt: Worktree, pr: PullRequest, branch: string): Promise<string> {
  const threads = pr.threads ?? [];
  const said = await handToBranch(wt.id, reviewPrompt(pr, branch, threads), `address the review on #${pr.number}`);
  writeHandoff(localStorage, wt.id, { pr: pr.number, head: pr.headOid, threads: threads.map((t) => t.id), at: Date.now() });
  return said;
}

/** Mark these threads resolved on GitHub. Once that's gone through (or
 *  none were picked), the handoff they came from is done with; a failure
 *  keeps it, so Mark resolved is still there to try again. Resolves with
 *  how many GitHub now shows resolved. */
export async function resolveThreads(wt: Worktree, pr: PullRequest, threads: ReviewThread[]): Promise<number> {
  let n = 0;
  if (threads.length && isPreview()) {
    const gone = new Set(threads.map((t) => t.id));
    previewPr(wt, pr, { threads: pr.threads?.filter((t) => !gone.has(t.id)) ?? null });
    n = threads.length;
  } else if (threads.length) {
    n = await invoke<number>("gh_pr_resolve_threads", { path: wt.path, url: pr.url, ids: threads.map((t) => t.id) });
  }
  writeHandoff(localStorage, wt.id, null);
  if (threads.length && !isPreview()) await refreshPrs([wt.id]);
  return n;
}

/** Remove the worktree and its local branch. `landed` (the PR merged at
 *  exactly this commit) deletes the branch with -D, since a squash merge
 *  leaves it "unmerged" to git; otherwise -d, which keeps a branch that
 *  still has commits nothing else holds. */
export async function cleanUp(wt: Worktree, force: boolean, landed: boolean, done = `Cleaned up ${wt.branch}`) {
  const project = getState().projects[wt.project_id];
  // The project's archive script first, when the removal will go ahead: git
  // refuses a checkout with changes unless forced, and then nothing should
  // have been torn down. A failure of the script is shown, not a stop.
  const g = getState().git[wt.id];
  const clean = !!g && !("error" in g) && g.staged + g.unstaged + g.untracked + g.conflicted === 0;
  if (force || clean) await runArchive(wt);
  await request("DeleteWorktree", { id: wt.id, force });
  if (!project || isPreview()) {
    flash(done);
    return;
  }
  try {
    await invoke("delete_branch", { repo: project.repo_path, branch: wt.branch, force: landed });
  } catch (e) {
    flash(
      landed
        ? `Removed the worktree; the branch stayed: ${e instanceof Error ? e.message : String(e)}`
        : `Removed the worktree. The ${wt.branch} branch has commits that aren't merged, so it was kept.`,
    );
    return;
  }
  flash(done);
}


/** Worktrees being cleaned up on their own, and ones that failed to, which
 *  are left for the Clean up button rather than tried again every tick. */
const cleaning = new Set<string>();

/** Clean up worktrees whose PR merged (autoclean.ts): their threads and
 *  worktree go, and the branch with them, once git agrees nothing is left
 *  (cleanup.rs). Files git ignores hold one back only when Settings › Cleanup
 *  says to keep them. */
function autoClean() {
  const s = getState();
  const watching = !document.hidden && document.hasFocus();
  for (const id of cleanable({ ...s, pinned: s.prefs.pinnedTasks }, Date.now(), watching)) {
    const wt = s.worktrees[id];
    const p = s.prs[id];
    const g = s.git[id];
    if (cleaning.has(id) || p?.kind !== "found" || !g || "error" in g) continue;
    cleaning.add(id);
    void (async () => {
      const { gitKeeps } = await import("./cleanupRunner");
      const keep = await gitKeeps(wt, { head: g.head, merged: true, anyLocalFiles: s.prefs.cleanup?.keepWhen === "any-local-files" });
      if (keep) return;
      await cleanUp(wt, false, true, `#${p.pr.number} merged, so its threads and the ${wt.branch} worktree are cleaned up`);
    })().catch((e) => flash(`Couldn't clean up ${wt.branch}: ${e instanceof Error ? e.message : String(e)}`));
  }
}

/** The prompt that hands a red CI run to an agent. */
export function fixCiPrompt(pr: PullRequest, branch: string): string {
  const which = pr.failing.length ? ` (${pr.failing.slice(0, 8).join(", ")})` : "";
  return `CI is failing on pull request #${pr.number} for ${branch}${which}. Use \`gh pr checks ${pr.number}\` and \`gh run view --log-failed\` to find out why, fix the cause (not the test, unless the test is wrong), run the relevant checks locally, then commit and push. Finish with what was wrong and what you changed.\n\n${NEEDS_YOU_REASONS}`;
}
