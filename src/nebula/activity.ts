// What's running in your projects (activity.rs): processes whose working
// folder is in a checkout, and what they started, on this machine and each
// other one that's connected; and what else is running there, by app. Read
// every few seconds while the Activity view is open, and now and then
// otherwise, for the sidebar's quiet hint on a busy project. Kept out of the
// app's state: it changes often and only a few places read it.
import { useEffect, useSyncExternalStore } from "react";
import { isPreview, sessionMetrics } from "./client";
import { invokeOn } from "./hubs";
import type { Machine } from "./machineLoadWatch";
import { getState, type State } from "./store";
import type { Agent } from "./types";

export interface Proc {
  pid: number;
  ppid: number;
  /** When it started, as `ps` says it: with the pid, which process it is. */
  started: string;
  paused: boolean;
  /** The process nebula started for the session it runs under. */
  sessionRoot: number | null;
  /** That session: a thread, a terminal, or an agent waiting for one. */
  agentId?: string;
  terminalId?: string;
  prewarm?: { worktree: string; kind: string };
  name: string;
  command: string;
  /** Percent of one core. */
  cpu: number;
  /** Resident memory, bytes. */
  memory: number;
  /** Running for, seconds. */
  elapsed: number;
  /** The checkout's path. */
  worktree: string;
  /** Its own folder is in the checkout; otherwise something there started it. */
  direct: boolean;
  /** Started by one of nebula's sessions. */
  nebula: boolean;
  ports: number[];
}

/** What an app outside your projects takes, all its processes together. */
export interface Other {
  name: string;
  cpu: number;
  memory: number;
  count: number;
}

export interface Activity {
  processes: Proc[] | null;
  /** Null from a server too old to say. */
  others: Other[] | null;
  /** nebula didn't say which process is whose. */
  missingMetrics?: boolean;
  error: string | null;
  /** When it was last read, ms. */
  at: number;
}

const NOTHING: Activity = { processes: null, others: null, error: null, at: 0 };
/** Each machine's last read; null is this one. */
const activity = new Map<Machine, Activity>();
const listeners = new Set<() => void>();
const of = (machine: Machine) => activity.get(machine) ?? NOTHING;

function set(machine: Machine, next: Partial<Activity>) {
  activity.set(machine, { ...of(machine), ...next });
  listeners.forEach((l) => l());
}

export function useActivity(machine: Machine = null): Activity {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => of(machine),
  );
}

const reading = new Map<Machine, Promise<void>>();
const GIVE_UP_MS = 12_000;

/** Read what's running there now, or wait for the read under way. */
export function refreshActivity(machine: Machine = null): Promise<void> {
  const under = reading.get(machine);
  if (under) return under;
  const job = read(machine).finally(() => reading.delete(machine));
  reading.set(machine, job);
  return job;
}

/** This machine, and the others that answer. */
const answering = (s: State): Machine[] => [null, ...Object.keys(s.hubs).filter((m) => s.hubs[m].state === "connected")];

export const refreshEverywhere = () => Promise.all(answering(getState()).map(refreshActivity));

type Report = { processes: Proc[]; others?: Other[] };

async function read(machine: Machine) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const s = getState();
    const roots = worktreesOn(s, machine).map((w) => w.path);
    const metrics = isPreview() ? [] : await sessionMetrics(machine ? (variant, body) => invokeOn(machine, "send", { request: { [variant]: body } }) : undefined);
    const owners = new Map(metrics?.map((m) => [m.pid, m]));
    const sessions: Record<number, string> = {};
    for (const [pid, { session: ref, prewarm }] of owners) {
      const item = "Agent" in ref ? s.agents[ref.Agent] : s.terminals[ref.Terminal];
      const wt = s.worktrees[prewarm?.worktree ?? item?.worktree_id];
      if (wt && (s.machineOf[wt.id] ?? null) === machine) sessions[pid] = wt.path;
    }
    // A machine that went to sleep mid-read would hold up every later one.
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new Error("no answer in 12 seconds")), GIVE_UP_MS);
    });
    const { processes, others } = isPreview()
      ? (await import("./mockActivity")).mockActivity(s, machine, previewActions)
      : await Promise.race([invokeOn<Report>(machine, "activity_report", { roots, sessions }), late]);
    for (const p of processes) {
      const metric = owners.get(p.sessionRoot ?? -1);
      if (metric?.prewarm) { p.prewarm = metric.prewarm; continue; }
      const ref = metric?.session;
      if (ref && "Agent" in ref) p.agentId = ref.Agent;
      else if (ref) p.terminalId = ref.Terminal;
    }
    set(machine, { processes, others: others ?? null, missingMetrics: !metrics, error: null, at: Date.now() });
  } catch (e) {
    set(machine, { error: String(e instanceof Error ? e.message : e) });
  } finally {
    clearTimeout(timer);
  }
}

/** How often each is read: with Activity open, and without. */
const every = (machine: Machine, open: boolean) => (open ? (machine ? 4_000 : 3_000) : machine ? 60_000 : 15_000);

/** Mount once. */
export function useActivityPolling() {
  useEffect(() => {
    const last = new Map<Machine, number>();
    const tick = () => {
      const s = getState();
      if (document.hidden || !s.loaded) return;
      for (const m of answering(s)) {
        if (Date.now() - (last.get(m) ?? 0) < every(m, s.view === "activity")) continue;
        last.set(m, Date.now());
        void refreshActivity(m);
      }
    };
    tick();
    const t = setInterval(tick, 1_000);
    return () => clearInterval(t);
  }, []);
}

/** What was done to the preview's made-up processes. */
const previewActions = new Map<number, ProcessAction>();
export type ProcessAction = "pause" | "resume" | "stop" | "force";

/** Pause, continue or end a process, or with `tree` a session and all it
 *  started, on the machine it runs on; the scan reads again. */
export async function controlProcess(p: Proc, action: ProcessAction, tree = false, machine: Machine = null) {
  try {
    if (!isPreview()) {
      await invokeOn(machine, "stop_process", { target: { pid: p.pid, started: p.started, tree }, action });
    } else {
      for (const row of of(machine).processes ?? []) {
        if (row.pid === p.pid || (tree && row.sessionRoot === p.pid)) previewActions.set(row.pid, action);
      }
    }
  } finally {
    // One under way may have looked before this.
    await reading.get(machine);
    await refreshActivity(machine);
    setTimeout(() => void refreshActivity(machine), 800);
  }
}

/** A machine's checkouts: the only ones its processes can be in. */
export const worktreesOn = (s: Pick<State, "worktrees" | "machineOf">, machine: Machine) =>
  Object.values(s.worktrees).filter((w) => (s.machineOf[w.id] ?? null) === machine);

export interface Load {
  count: number;
  cpu: number;
  memory: number;
}

/** Each project's processes added up, by project id. */
export function projectLoad(s: State, processes: Proc[]): Map<string, Load> {
  const byPath = new Map(worktreesOn(s, null).map((w) => [w.path, w.project_id]));
  const out = new Map<string, Load>();
  for (const p of processes) {
    const id = byPath.get(p.worktree);
    if (!id) continue;
    const l = out.get(id) ?? { count: 0, cpu: 0, memory: 0 };
    l.count++;
    l.cpu += p.cpu;
    l.memory += p.memory;
    out.set(id, l);
  }
  return out;
}

/** Busy enough to mention in the sidebar. */
export const busy = (l: Load | undefined) => !!l && (l.cpu >= 10 || l.memory >= 500 * 1024 ** 2);

export function bytes(n: number): string {
  if (!n) return "0 B";
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export const percent = (cpu: number) => `${cpu >= 10 ? Math.round(cpu) : cpu.toFixed(1)}%`;

export function uptime(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86_400) return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
  return `${Math.floor(secs / 86_400)}d ${Math.floor((secs % 86_400) / 3600)}h`;
}

/** The thread a process came from, by the process nebula started for it. */
export function sessionOf(s: State, p: Proc): Agent | null {
  return p.agentId ? s.agents[p.agentId] ?? null : null;
}

/** The thread's own process while it's paused: with it stopped, nothing the
 *  thread is asked happens, whatever its children do. */
export const pausedRoot = (processes: Proc[] | null, agentId: string): Proc | null =>
  processes?.find((p) => p.paused && p.agentId === agentId && p.pid === p.sessionRoot) ?? null;

/** Running in a project where nothing is at work: no session busy or
 *  waiting there, no terminal open, and not started by a session. A dev
 *  server or test browser left behind, most likely. */
export function leftRunning(s: State, p: Proc, machine: Machine = null): boolean {
  if (p.nebula) return false;
  const wt = worktreesOn(s, machine).find((w) => w.path === p.worktree);
  if (!wt) return false;
  const checkouts = new Set(Object.values(s.worktrees).filter((w) => w.project_id === wt.project_id).map((w) => w.id));
  const working = Object.values(s.agents).some(
    (a) => checkouts.has(a.worktree_id) && (a.status === "running" || a.status === "needs_feedback"),
  );
  const terminal = Object.values(s.terminals).some((t) => checkouts.has(t.worktree_id) && t.alive);
  return !working && !terminal;
}
