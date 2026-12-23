// Runs started from the app (S147), a retry or a Run now, followed until
// they show finished in a read of n8n: the button reads "Retrying…" or
// "Running…" until then, and gives up after a minute ("Started, still
// running"). And a workflow's On/Off while the switch is being thrown.
// Pure, so its tests run under Node; pipelineActions.ts keeps the state.
import { toneOf } from "./n8n.ts";
import type { N8nExecution, N8nSnapshot, N8nWorkflow } from "./n8nTypes.ts";

export interface PendingRun {
  workflowId: string;
  kind: "retry" | "run";
  /** The failed run being retried. */
  of?: string;
  /** The run to watch. A webhook names none: its run is the workflow's
   *  first started after the click, and is filled in once it shows. */
  executionId: string | null;
  /** When it was clicked, ms. */
  at: number;
}

/** Why Run now can't start a workflow from here, and how the workflow stood then. */
export interface Blocked {
  reason: string;
  hasWebhook: boolean;
  on: boolean;
}

/** The reason, while the workflow is still as it was: a webhook added or a
 *  switch thrown in n8n since may have lifted it. */
export const blockedNow = (b: Blocked | undefined, w: N8nWorkflow): string | null => (b && b.hasWebhook === w.hasWebhook && b.on === w.on ? b.reason : null);

export interface Settled {
  /** Still under way, or not read yet. */
  pending: PendingRun[];
  /** Finished, with the run as last read. */
  done: { run: PendingRun; execution: N8nExecution }[];
  /** Not finished a minute after the click. */
  gaveUp: PendingRun[];
}

/** While runs are pending, n8n is read this often. */
export const POLL_MS = 3_000;
/** How long the button waits for a run to finish. */
export const GIVE_UP_MS = 60_000;
/** How far n8n's clock may be behind this one when a webhook's run is matched. */
const SKEW_MS = 2_000;

const finished = (e: N8nExecution) => ["success", "error", "crashed", "canceled"].includes(e.status);

function startOf(e: N8nExecution): number {
  const t = Date.parse(e.startedAt ?? "");
  return Number.isNaN(t) ? NaN : t;
}

/** The run a pending one is: by its id, else the workflow's first run
 *  started after the click (runs are listed newest first). */
export function matchRun(p: PendingRun, w: N8nWorkflow | undefined): N8nExecution | undefined {
  if (!w) return undefined;
  if (p.executionId) return w.executions.find((e) => e.id === p.executionId);
  const after = w.executions.filter((e) => e.id !== p.of && startOf(e) >= p.at - SKEW_MS);
  return after[after.length - 1];
}

/** Where each pending run is after a read of n8n, at `now`. */
export function settle(pending: PendingRun[], snapshot: N8nSnapshot | null | undefined, now: number): Settled {
  const out: Settled = { pending: [], done: [], gaveUp: [] };
  for (const p of pending) {
    const e = matchRun(
      p,
      snapshot?.workflows.find((w) => w.id === p.workflowId),
    );
    const run = e && !p.executionId ? { ...p, executionId: e.id } : p;
    if (e && finished(e)) out.done.push({ run, execution: e });
    else if (now - p.at > GIVE_UP_MS) out.gaveUp.push(run);
    else out.pending.push(run);
  }
  return out;
}

/** The pending run for this workflow (a Run now), or for this failed run (a
 *  retry of it). */
export const pendingRun = (pending: PendingRun[], workflowId: string) => pending.find((p) => p.workflowId === workflowId && p.kind === "run");
export const pendingRetry = (pending: PendingRun[], executionId: string) => pending.find((p) => p.kind === "retry" && p.of === executionId);
/** Whether the workflow is running again since run `e`: a run listed above it,
 *  or one just asked for here. */
export function newerUnderWay(w: N8nWorkflow, e: N8nExecution, pending: PendingRun[], asking: string[]): boolean {
  const above = w.executions.slice(0, Math.max(0, w.executions.findIndex((x) => x.id === e.id)));
  return (
    above.some((x) => toneOf(x.status) === "busy") ||
    pending.some((p) => p.workflowId === w.id) ||
    asking.some((a) => a === `run:${w.id}` || w.executions.some((x) => a === `retry:${x.id}`))
  );
}
/** Any retry of a workflow's runs under way (the Inbox's row). */
export const retrying = (pending: PendingRun[], workflowId: string) => pending.some((p) => p.kind === "retry" && p.workflowId === workflowId);

/** A switch being thrown: on or off until n8n says, and after, until a read
 *  shows it. */
export interface Throw {
  on: boolean;
  /** When n8n agreed, ms; null while asking. */
  doneAt: number | null;
}

/** How long a thrown switch holds against reads that don't show it yet. */
export const THROW_HOLD_MS = 20_000;

/** On or off as shown: the switch's way while it's being thrown, then the
 *  read's once it agrees, or after a while whatever the read says. */
export function shownOn(w: N8nWorkflow, t: Throw | undefined, now: number): boolean {
  if (!t) return w.on;
  if (t.doneAt == null) return t.on;
  return w.on === t.on || now - t.doneAt > THROW_HOLD_MS ? w.on : t.on;
}
