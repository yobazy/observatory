// Retry, Run now and On/Off from the desktop (S147), over the app's Rust
// side (src-tauri/src/n8n/actions.rs) and pendingRuns.ts. A run started
// here is followed by reading n8n every 3 s until it shows finished; its
// status then shows in the row (and a success clears the workflow's
// failure, S146). A switch is thrown at once and thrown back, with n8n's
// reason, when n8n says no.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { firstInstance, getN8n, onN8n, refreshN8n } from "./n8nLoad";
import { flash } from "./notices";
import { statusWord } from "./n8n";
import { POLL_MS, settle, THROW_HOLD_MS, type Blocked, type PendingRun, type Throw } from "./pendingRuns";

type RunAnswer = { kind: "started"; executionId: string | null; viaWebhook: boolean } | { kind: "blocked"; reason: string };

export interface PipelineActions {
  pending: PendingRun[];
  /** Given up on a minute after the click: still running, see it in n8n. */
  late: PendingRun[];
  /** Workflows Run now can't start from here, and why (blockedNow). */
  blocked: Record<string, Blocked>;
  /** Switches being thrown, by workflow. */
  throws: Record<string, Throw>;
  /** Clicks n8n hasn't answered yet: `run:<workflow>`, `retry:<run>`. */
  asking: string[];
}

let state: PipelineActions = { pending: [], late: [], blocked: {}, throws: {}, asking: [] };
const subs = new Set<() => void>();

function set(next: Partial<PipelineActions>) {
  state = { ...state, ...next };
  subs.forEach((f) => f());
}

const onChange = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

export const usePipelineActions = () => useSyncExternalStore(onChange, () => state);

const ask = (key: string, on: boolean) => set({ asking: on ? [...state.asking, key] : state.asking.filter((k) => k !== key) });

const workflowOf = (id: string) => {
  const inst = firstInstance(getN8n());
  return inst ? getN8n().snapshots[inst.id]?.workflows.find((x) => x.id === id) : undefined;
};

const nameOf = (workflowId: string) => workflowOf(workflowId)?.name ?? "the workflow";

const reasonOf = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "n8n didn't say why.");

/** Retry a failed run, with the workflow as it is now in n8n. */
export async function retryRun(workflowId: string, executionId: string) {
  const inst = firstInstance(getN8n());
  const key = `retry:${executionId}`;
  if (!inst || state.asking.includes(key)) return;
  const at = Date.now();
  ask(key, true);
  try {
    const id = await invoke<string | null>("n8n_retry", { id: inst.id, executionId });
    set({ pending: [...state.pending, { workflowId, kind: "retry", of: executionId, executionId: id, at }] });
  } catch (e) {
    flash(`Couldn't retry ${nameOf(workflowId)}. ${reasonOf(e)}`, 6000);
  } finally {
    ask(key, false);
  }
}

/** Said yes to since the app opened: Run now doesn't ask about these again. */
const agreed = new Set<string>();

/** What to ask before the first Run now of a workflow, null once agreed to:
 *  a run is for real, and nothing here can stop one. */
export function runAsk(workflowId: string): { title: string; message: string; onConfirm: () => Promise<void> } | null {
  if (agreed.has(workflowId)) return null;
  const w = workflowOf(workflowId);
  return {
    title: `Run ${nameOf(workflowId)} now?`,
    message: `${w && !w.on ? "It's off, so only this run starts. " : ""}It runs for real: anything it sends or changes goes out. Once started, it can only be stopped in n8n.`,
    onConfirm: async () => {
      agreed.add(workflowId);
      void runNow(workflowId);
    },
  };
}

/** Run a workflow now: by n8n's `/run`, else through its webhook. */
export async function runNow(workflowId: string) {
  const inst = firstInstance(getN8n());
  const key = `run:${workflowId}`;
  if (!inst || state.asking.includes(key)) return;
  const at = Date.now();
  const { hasWebhook = false, on = false } = workflowOf(workflowId) ?? {};
  ask(key, true);
  set({ late: state.late.filter((p) => !(p.kind === "run" && p.workflowId === workflowId)) });
  try {
    const got = await invoke<RunAnswer>("n8n_run", { id: inst.id, workflowId });
    if (got.kind === "blocked") set({ blocked: { ...state.blocked, [workflowId]: { reason: got.reason, hasWebhook, on } } });
    else set({ pending: [...state.pending, { workflowId, kind: "run", executionId: got.executionId, at }] });
  } catch (e) {
    flash(`Couldn't run ${nameOf(workflowId)}. ${reasonOf(e)}`, 6000);
  } finally {
    ask(key, false);
  }
}

/** Turn a workflow on or off; thrown back, with n8n's reason, if it won't. */
export async function switchOn(workflowId: string, on: boolean) {
  const inst = firstInstance(getN8n());
  if (!inst || state.throws[workflowId]?.doneAt === null) return;
  const throwOf = (t: Throw | null) => {
    const { [workflowId]: _was, ...rest } = state.throws;
    set({ throws: t ? { ...rest, [workflowId]: t } : rest });
  };
  throwOf({ on, doneAt: null });
  try {
    await invoke("n8n_set_on", { id: inst.id, workflowId, on });
    const done: Throw = { on, doneAt: Date.now() };
    throwOf(done);
    // A reason Run now gave about it being off no longer holds.
    const { [workflowId]: _reason, ...blocked } = state.blocked;
    set({ blocked });
    setTimeout(() => state.throws[workflowId] === done && throwOf(null), THROW_HOLD_MS + 1000);
  } catch (e) {
    throwOf(null);
    flash(`Couldn't turn ${nameOf(workflowId)} ${on ? "on" : "off"}. ${reasonOf(e)}`, 8000);
  }
}

/** How long a given-up run's link stays. */
const LATE_KEEP_MS = 10 * 60_000;

/** A given-up run once it's been opened in n8n. */
export const forgetLate = (p: PendingRun) => set({ late: state.late.filter((x) => x !== p) });

/** Mount once: follows the runs started here through each read of n8n,
 *  reading every 3 s while any is under way. */
export function usePipelineActionsFeed() {
  useEffect(() => {
    const step = () => {
      if (!state.pending.length && !state.late.length) return;
      const inst = firstInstance(getN8n());
      const snap = inst ? getN8n().snapshots[inst.id] : null;
      const now = Date.now();
      const s = settle(state.pending, snap, now);
      // Given-up runs are still matched as reads come in, and leave once done.
      const late = settle(
        state.late.filter((p) => now - p.at < LATE_KEEP_MS),
        snap,
        now,
      );
      for (const { run, execution } of s.done) {
        flash(`${nameOf(run.workflowId)}: ${run.kind === "retry" ? "retry" : "run"} ${statusWord(execution.status).toLowerCase()}`);
      }
      const changed =
        s.done.length || s.gaveUp.length || late.done.length || late.pending.length + late.gaveUp.length !== state.late.length || s.pending.some((p, i) => p !== state.pending[i]);
      if (changed) set({ pending: s.pending, late: [...late.pending, ...late.gaveUp, ...s.gaveUp] });
    };
    const off = onN8n(step);
    const tick = setInterval(() => {
      step();
      const inst = firstInstance(getN8n());
      if (inst && state.pending.length) void refreshN8n(inst.id);
    }, POLL_MS);
    return () => {
      off();
      clearInterval(tick);
    };
  }, []);
}
