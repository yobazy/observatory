// Session health (S85) in the desktop app: every thread's context, idle
// compactions and auto-continue, read from `threads_health` (src-tauri
// health/) when the daemon connects and kept current by the
// `observatory://health` event; the machine's two switches; and the
// per-thread "Don't". The machine decides and acts; this only shows it and
// passes the switches on. Another machine's threads' come over its
// connection (hubs.ts). The browser preview has none.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview } from "./client";
import { flash, getState, useAppState } from "./store";
import { HEALTH_EVENT, gather, withAllHealth, withHealth, withMachine, type HealthSettings, type ThreadHealth } from "./sessionHealth.ts";

interface Health {
  threads: Record<string, ThreadHealth>;
  settings: HealthSettings | null;
}

let state: Health = { threads: {}, settings: null };
const subs = new Set<() => void>();
const set = (next: Partial<Health>) => {
  state = { ...state, ...next };
  subs.forEach((f) => f());
};

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
const useHealth = () => useSyncExternalStore(subscribe, () => state);

/** The machine says each thread on its own, and all of them at once on its
 *  first look after the app opens: one redraw for the lot, not one each. */
const heard = gather<ThreadHealth>((all) => set({ threads: withAllHealth(state.threads, all) }));
export function hear(h: ThreadHealth) {
  heard.add(h);
}

export async function loadHealth() {
  if (isPreview()) return;
  const [all, settings] = await Promise.all([
    invoke<ThreadHealth[]>("threads_health", { agents: null }).catch(() => null),
    invoke<HealthSettings>("session_health_settings").catch(() => null),
  ]);
  if (all) takeAll(null, all);
  if (settings) set({ settings });
}

/** Everything a machine says of its threads (null: this one), in place of
 *  what it said before. */
export function takeAll(machine: string | null, all: ThreadHealth[]) {
  // What was said before this answer goes in first, so the answer wins.
  heard.flush();
  const { machineOf } = getState();
  set({ threads: withMachine(state.threads, all, (id) => (machineOf[id] ?? null) === machine) });
}

/** Mount once: reads everything when the daemon connects, then hears changes. */
export function useHealthWatch() {
  const connected = useAppState().link.state === "connected";
  useEffect(() => {
    if (connected) void loadHealth();
  }, [connected]);
  useEffect(() => {
    if (isPreview()) return;
    const off = listen<ThreadHealth>(HEALTH_EVENT, (e) => hear(e.payload));
    return () => void off.then((f) => f());
  }, []);
}

/** One thread's now. */
export const healthOf = (agent: string): ThreadHealth | null => state.threads[agent] ?? null;

/** One thread's; a row redraws only when its own changes. */
export const useThreadHealth = (agent: string | undefined): ThreadHealth | null =>
  useSyncExternalStore(subscribe, () => (agent ? (state.threads[agent] ?? null) : null));

/** What the machines say of the threads stopped at a usage limit, as one
 *  string: another once any of that changes, and not for a context growing. */
let limitsOf: { threads: Health["threads"]; said: string } | null = null;
export function limitsSaid(): string {
  if (limitsOf?.threads !== state.threads) {
    const said = Object.values(state.threads).flatMap((t) => (t.limit || t.continue ? [[t.agent, t.limit?.at, t.continue?.state, t.continue?.resetAt, t.continue?.fullAt, t.continue?.sentAt].join(" ")] : []));
    limitsOf = { threads: state.threads, said: said.join("\n") };
  }
  return limitsOf!.said;
}
export { subscribe as onHealth };

/** The threads stopped at a usage limit whose auto-continue hasn't gone yet. */
export function useLimitedThreads(): string[] {
  const { threads } = useHealth();
  return useMemo(() => Object.values(threads).flatMap((t) => (t.continue && t.continue.state !== "sent" ? [t.agent] : [])), [threads]);
}

export const useHealthSettings = () => useHealth().settings;

/** "Don't auto-continue" (or compact) this thread, or let it again. */
export async function setThreadHealth(agent: string, patch: { noCompact?: boolean; noContinue?: boolean }) {
  try {
    const h = await invoke<ThreadHealth>("set_thread_health", { agent, noCompact: patch.noCompact ?? null, noContinue: patch.noContinue ?? null });
    set({ threads: withHealth(state.threads, h) });
  } catch (e) {
    flash(`Couldn't change it: ${e instanceof Error ? e.message : String(e)}`, 6000);
  }
}

/** Settings › Agents › Sessions: the machine's switches. */
export async function setHealthSettings(patch: { idleCompaction?: boolean; autoContinue?: boolean }) {
  try {
    const settings = await invoke<HealthSettings>("set_session_health", {
      idleCompaction: patch.idleCompaction ?? null,
      autoContinue: patch.autoContinue ?? null,
    });
    set({ settings });
  } catch (e) {
    flash(`Couldn't change it: ${e instanceof Error ? e.message : String(e)}`, 6000);
  }
}
