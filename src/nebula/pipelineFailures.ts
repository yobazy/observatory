// A failed pipeline run that needs you (S146): one row per n8n workflow
// whose latest finished run failed, folded with the failures before it back
// to its last success, until a later run succeeds or you dismiss it. And
// which of a poll's new failures earn a notification. Pure, so its tests
// run under Node; pipelineFailuresLoad.ts keeps the dismissals and sends.
import type { N8nExecution, N8nSnapshot, N8nWorkflow } from "./n8nTypes.ts";

export interface PipelineFailure {
  workflowId: string;
  name: string;
  /** Failures in a row since its last success: "×3". */
  count: number;
  /** No success in the runs read, so there may be more than `count`. */
  orMore: boolean;
  /** The latest failed run. */
  latestId: string;
  status: "error" | "crashed";
  node?: string;
  error?: string;
  /** When it failed, ms. */
  at: number;
}

/** Dismissed rows: each workflow's latest failed run when you dismissed it. */
export type Dismissed = Record<string, string>;

/** How far back failures show from when an instance was connected. */
export const CONNECT_WINDOW_MS = 24 * 3600_000;

/** Runs read per workflow (src-tauri/src/n8n/poll.rs RUNS). */
const RUNS = 5;

const failed = (status: string): status is "error" | "crashed" => status === "error" || status === "crashed";
/** A run with a verdict: canceled is something you did, and the rest are
 *  under way or unknown, so neither says how the workflow is doing. */
const settled = (e: N8nExecution) => e.status === "success" || failed(e.status);

/** When a run ended, else began, ms; 0 when n8n gave neither. */
export function timeOf(e: N8nExecution): number {
  const t = Date.parse(e.stoppedAt ?? e.startedAt ?? "");
  return Number.isNaN(t) ? 0 : t;
}

/** A workflow's row, or null while its latest finished run succeeded. */
export function failureOf(w: N8nWorkflow): PipelineFailure | null {
  const runs = w.executions.filter(settled);
  const latest = runs[0];
  if (!latest || !failed(latest.status)) return null;
  const upTo = runs.findIndex((e) => e.status === "success");
  return {
    workflowId: w.id,
    name: w.name,
    count: upTo < 0 ? runs.length : upTo,
    orMore: upTo < 0 && w.executions.length >= RUNS,
    latestId: latest.id,
    status: latest.status,
    node: latest.failedNode,
    error: latest.error,
    at: timeOf(latest),
  };
}

/** What needs you from an instance's last read: one row per failing
 *  workflow, newest failure first, leaving out those you dismissed (until a
 *  newer failure) and those whose latest failure is from before `since`
 *  (a day before the instance was connected). */
export function needsYou(snapshot: N8nSnapshot | null | undefined, dismissed: Dismissed, since: number): PipelineFailure[] {
  if (!snapshot) return [];
  return snapshot.workflows
    .map(failureOf)
    .filter((f): f is PipelineFailure => !!f && f.at >= since && dismissed[f.workflowId] !== f.latestId)
    .sort((a, b) => b.at - a.at);
}

/** The `since` for an instance added at `addedAt`. */
export const sinceFor = (addedAt: number) => addedAt - CONNECT_WINDOW_MS;

/** The dismissals with this workflow's row hidden until a newer failure. */
export function dismiss(dismissed: Dismissed, workflowId: string, latestFailedId: string): Dismissed {
  return { ...dismissed, [workflowId]: latestFailedId };
}

/** Dismissals read back from localStorage; a broken record is none. */
export function readDismissed(raw: string | null): Dismissed {
  try {
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

/** How often in a row: "failed ×3", "crashed ×1", "failed ×5+". */
export const timesWords = (f: PipelineFailure) => `${f.status === "crashed" ? "crashed" : "failed"} ×${f.count}${f.orMore ? "+" : ""}`;

/** The row in a line: "failed ×3 · Fetch feed: The service refused…". */
export function failureWords(f: PipelineFailure): string {
  const times = timesWords(f);
  const where = f.node && f.error ? `${f.node}: ${f.error}` : (f.node ?? f.error ?? "");
  return where ? `${times} · ${where}` : times;
}

export interface FailureNotice {
  workflowId: string;
  executionId: string;
  title: string;
  body: string;
}

/** Failures that ended longer ago than this aren't news. */
const NEWS_MS = 24 * 3600_000;

/** The notifications a new read earns: one per workflow with a failed run
 *  not seen failed in the read before, while that workflow is failing, for
 *  its newest such run. None for the first read (what was failing at
 *  connect, or at launch), and none in quiet hours: the row waits in the
 *  Inbox, and as `prev` moves on it isn't notified after. */
export function toNotify(prev: N8nSnapshot | null | undefined, next: N8nSnapshot, now: number, quiet: boolean): FailureNotice[] {
  if (quiet || !prev || prev.readAt == null || prev.id !== next.id) return [];
  const seen = new Set(prev.workflows.flatMap((w) => w.executions.filter((e) => failed(e.status)).map((e) => e.id)));
  const out: FailureNotice[] = [];
  for (const w of next.workflows) {
    const row = failureOf(w);
    if (!row) continue;
    const fresh = w.executions.find((e) => failed(e.status) && !seen.has(e.id) && now - timeOf(e) <= NEWS_MS);
    if (!fresh) continue;
    const verb = fresh.status === "crashed" ? "crashed" : "failed";
    out.push({
      workflowId: w.id,
      executionId: fresh.id,
      title: fresh.failedNode ? `${w.name} ${verb} at ${fresh.failedNode}` : `${w.name} ${verb}`,
      body: [fresh.error, row.count > 1 ? `${row.count}${row.orMore ? "+" : ""} failures in a row` : ""].filter(Boolean).join("\n"),
    });
  }
  return out;
}

/** The workflows' ids with the failing ones first: the order Pipelines
 *  opens in. */
export const failingFirst = (all: readonly N8nWorkflow[]) => [...all.filter((w) => failureOf(w)), ...all.filter((w) => !failureOf(w))].map((w) => w.id);

/** The workflows in an order set before, any new one last: a read never
 *  moves a row, so a click lands on the one you saw. */
export function inOrder(all: readonly N8nWorkflow[], ids: readonly string[]): N8nWorkflow[] {
  const at = (w: N8nWorkflow) => (ids.includes(w.id) ? ids.indexOf(w.id) : ids.length);
  return [...all].sort((a, b) => at(a) - at(b));
}
