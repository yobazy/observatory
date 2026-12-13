// The PR panel's reads and writes (gh/panel.rs), kept per PR head commit so
// opening the panel again, or another thread on the branch, doesn't ask
// GitHub again until the branch moves or the poll sees the threads change.
// Send hands the ticked threads and checks to the agent on the branch.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { handToBranch } from "./queue";
import { refreshPrs, type PullRequest } from "./prs";
import { writeHandoff } from "./prReview";
import { checkJob, cleanLog, foldPanelThreads, panelPrompt, threadsSig, type CheckForPrompt, type FailedCheck, type PanelThread } from "./prPanel";
import type { Worktree } from "./types";

export type LogRead = { kind: "log"; lines: string[] } | { kind: "none"; why: string };

const threadReads = new Map<string, { sig: string; read: Promise<PanelThread[]> }>();
const logReads = new Map<string, Promise<LogRead>>();

const headKey = (pr: PullRequest) => `${pr.url}@${pr.headOid}`;

/** Drop a read that failed, so the next ask tries again. */
function keep<T>(cache: Map<string, T>, key: string, value: T, read: Promise<unknown>) {
  cache.set(key, value);
  read.catch(() => cache.get(key) === value && cache.delete(key));
}

/** The PR's open threads with their code, read once per head commit and
 *  again when the polled threads have changed (a reply, a resolve). */
export function readThreads(wt: Worktree, pr: PullRequest): Promise<PanelThread[]> {
  const key = headKey(pr);
  const sig = threadsSig(pr.threads);
  const had = threadReads.get(key);
  if (had && had.sig === sig) return had.read;
  const read = (async () => {
    const repo = isPreview()
      ? (await import("./mockReview")).mockPanelThreads()
      : await invoke<unknown>("gh_pr_threads", { path: wt.path, url: pr.url, number: pr.number });
    return foldPanelThreads(repo);
  })();
  keep(threadReads, key, { sig, read }, read);
  return read;
}

/** A failing check's log, its last 80 lines cleaned; or why there's none
 *  (another CI's check, whose log gh can't read). */
export function readLog(wt: Worktree, pr: PullRequest, check: FailedCheck): Promise<LogRead> {
  const key = `${pr.headOid}|${check.name}|${check.url}`;
  const had = logReads.get(key);
  if (had) return had;
  const job = checkJob(check.url);
  const read: Promise<LogRead> = !job
    ? Promise.resolve({ kind: "none", why: check.url ? "it isn't a GitHub Actions job, so its log is on its own page" : "GitHub gave no link for it" })
    : (async () => {
        const raw = isPreview()
          ? (await import("./mockReview")).mockRunLog()
          : await invoke<string>("gh_run_log", { path: wt.path, repo: job.repo, run: job.run, job: job.job });
        const lines = cleanLog(raw);
        return lines.length ? { kind: "log", lines } : { kind: "none", why: "gh found no failed step in it" };
      })();
  keep(logReads, key, read, read);
  return read;
}

/** Reply on a thread as you; the PR is read again so the panel shows it. */
export async function replyOn(wt: Worktree, pr: PullRequest, thread: PanelThread, body: string): Promise<void> {
  if (isPreview()) (await import("./mockReview")).mockReply(thread.id, body);
  else await invoke<string>("gh_pr_reply", { path: wt.path, url: pr.url, thread: thread.id, body });
  threadReads.delete(headKey(pr));
  await refreshPrs([wt.id]);
}

/** Mark one thread resolved on GitHub, from its Resolve button. */
export async function resolveOne(wt: Worktree, pr: PullRequest, thread: PanelThread): Promise<void> {
  if (isPreview()) (await import("./mockReview")).mockResolve(thread.id);
  else if ((await invoke<number>("gh_pr_resolve_threads", { path: wt.path, url: pr.url, ids: [thread.id] })) < 1) throw new Error("GitHub didn't mark it resolved");
  threadReads.delete(headKey(pr));
  await refreshPrs([wt.id]);
}

/** Hand the ticked threads and checks to the agent on the branch, as one
 *  prompt; logs not read yet are read first. The threads are remembered
 *  for Mark resolved, as Address review does. Resolves with what happened. */
export async function sendPicked(wt: Worktree, pr: PullRequest, branch: string, threads: PanelThread[], checks: FailedCheck[]): Promise<string> {
  const logs: CheckForPrompt[] = await Promise.all(
    checks.map(async (check) => {
      const log = await readLog(wt, pr, check).catch((e): LogRead => ({ kind: "none", why: `gh couldn't read it (${e instanceof Error ? e.message : String(e)})` }));
      return log.kind === "log" ? { check, log: log.lines } : { check, log: null, why: log.why };
    }),
  );
  const what = threads.length && checks.length ? `work through #${pr.number}'s review and CI` : threads.length ? `address the review on #${pr.number}` : `fix CI on ${branch}`;
  const said = await handToBranch(wt.id, panelPrompt(pr, branch, threads, logs), what);
  if (threads.length) writeHandoff(localStorage, wt.id, { pr: pr.number, head: pr.headOid, threads: threads.map((t) => t.id), at: Date.now() });
  return said;
}
