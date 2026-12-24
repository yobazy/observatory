// The task board's tasks (S173), kept in this app's localStorage, and the
// watch for the step reports of turns it sent (sharedTasks.ts).
import { useEffect, useReducer, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { flash, getState, useAppState, type State } from "./store";
import { isPreview } from "./client";
import { allLanded } from "./landed";
import type { Transcript } from "./transcript";
import { current, heldUp, lane, owners, reported, type SharedTask } from "./sharedTasks";

const key = "observatory.sharedTasks.v1";
type Board = { tasks: SharedTask[]; verify: Record<string, boolean> };
function read(): Board {
  const raw = localStorage.getItem(key);
  if (!raw) return { tasks: [], verify: {} };
  const value: Board = JSON.parse(raw);
  if (!value?.verify || !Array.isArray(value.tasks) || !value.tasks.every(t =>
    typeof t?.title === "string" && Array.isArray(t.steps) && t.steps.length &&
    t.steps.every(s => typeof s?.text === "string" && Object.hasOwn(owners, s.owner))))
    throw Error("Could not read the saved task board. Existing data was left intact.");
  return value;
}
let board: Board | undefined;
function snapshot() {
  if (!board) {
    try { board = read(); }
    catch {
      // Keep the rest of the app usable. Writes still call read() and fail
      // before overwriting an unreadable board.
      board = { tasks: [], verify: {} };
      queueMicrotask(() => flash("Could not read the saved task board on this device."));
    }
  }
  return board;
}
const listeners = new Set<() => void>();
function reload(event?: StorageEvent) {
  if (event?.key && event.key !== key) return;
  board = undefined;
  listeners.forEach(f => f());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  if (listeners.size === 1) window.addEventListener("storage", reload);
  return () => { listeners.delete(fn); if (!listeners.size) window.removeEventListener("storage", reload); };
}
export function useSharedTasks() {
  return useSyncExternalStore(subscribe, snapshot);
}

/** Why a task's agent step waits on you, from its thread as it is now. */
export function heldNow(s: State, t: SharedTask): string | null {
  const thread = t.steps[current(t)]?.thread;
  return heldUp(t, thread ? s.agents[thread] : null, Date.now(), allLanded(s));
}

/** Looks again every 5 s while an agent has a step: a report that doesn't
 *  come changes nothing else that would redraw. */
export function useHeldClock() {
  const on = useSharedTasks().tasks.some((t) => !!t.steps[current(t)]?.thread);
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(again, 5000);
    return () => clearInterval(timer);
  }, [on]);
}

/** How many tasks wait on a step of yours, for the rail. */
export function useWaitingTasks(): number {
  const s = useAppState();
  useHeldClock();
  return useSharedTasks().tasks.filter((t) => lane(t, !!heldNow(s, t)) === "needs").length;
}

/** Add, change or (with no `after`) remove a task. `before` is the task as
 *  you saw it: one changed since, here or in another window, is refused.
 *  `verify` keeps the project's choice for its next task. */
export function saveTask(before: SharedTask | undefined, after?: SharedTask, verify?: boolean) {
  const data = read();
  const id = (before ?? after)!.id;
  const i = data.tasks.findIndex(t => t.id === id);
  if (JSON.stringify(data.tasks[i]) !== JSON.stringify(before)) throw Error("This task changed. Reopen it to see the latest steps.");
  if (after && i < 0) data.tasks.unshift(after);
  else if (after) data.tasks[i] = after;
  else data.tasks.splice(i, 1);
  if (after && verify !== undefined) data.verify[after.project] = verify;
  localStorage.setItem(key, JSON.stringify(data));
  reload();
}

/** The agents whose threads are read for reports. */
export const reports = (kind: string) => kind === "claude" || kind === "codex";

// A turn ending or being read never completes a step. Only accept agent
// messages containing the unique receipt issued for this specific assignment.
/** Tasks whose thread is being read. */
const reading = new Set<string>();
async function sync(t: SharedTask) {
  const run = t.run;
  if (!run || reading.has(t.id)) return;
  const a = getState().agents[run.thread];
  if (!a?.session_id || !reports(a.kind)) return;
  reading.add(t.id);
  try {
    const log = await invoke<Transcript | null>("thread_transcript", {
      session: a.session_id, kind: a.kind, from: null, last: 20, talk: true,
    }).catch(() => null);
    if (!log) return;
    const next = reported(t, log.entries.filter(e => e.kind === "claude").map(e => e.text).join("\n"));
    if (next !== t && snapshot().tasks.includes(t)) saveTask(t, next);
  } catch (e) {
    flash(String(e));
  } finally {
    reading.delete(t.id);
  }
}

/** Mount once, in the main window (App.tsx): read the threads at work on the
 *  board's steps for their reports. */
export function useTaskReports() {
  const { tasks } = useSharedTasks();
  useEffect(() => {
    if (isPreview() || !tasks.some(t => t.run)) return;
    const poll = () => {
      for (const t of tasks) if (t.run && current(t) >= 0) void sync(t);
    };
    poll();
    const timer = setInterval(poll, 10000);
    return () => clearInterval(timer);
  }, [tasks]);
}
