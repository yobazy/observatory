// Session health (S85) in the desktop app: every thread's context, idle
// compactions and auto-continue, read from `threads_health` (src-tauri
// health/) when the daemon connects and kept current by the
// `observatory://health` event; the machine's two switches; and the
// per-thread "Don't". The machine decides and acts; this only shows it and
// passes the switches on. The browser preview has none.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview } from "./client";
import { flash, useAppState } from "./store";
import { HEALTH_EVENT, withHealth, type HealthSettings, type ThreadHealth } from "./sessionHealth.ts";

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

const useHealth = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );

async function load() {
  if (isPreview()) return;
  const [all, settings] = await Promise.all([
    invoke<ThreadHealth[]>("threads_health", { agents: null }).catch(() => null),
    invoke<HealthSettings>("session_health_settings").catch(() => null),
  ]);
  if (all) set({ threads: Object.fromEntries(all.map((h) => [h.agent, h])) });
  if (settings) set({ settings });
}

/** Mount once: reads everything when the daemon connects, then hears changes. */
export function useHealthWatch() {
  const connected = useAppState().link.state === "connected";
  useEffect(() => {
    if (connected) void load();
  }, [connected]);
  useEffect(() => {
    if (isPreview()) return;
    const off = listen<ThreadHealth>(HEALTH_EVENT, (e) => set({ threads: withHealth(state.threads, e.payload) }));
    return () => void off.then((f) => f());
  }, []);
}

export const useThreadHealth = (agent: string | undefined): ThreadHealth | null => {
  const h = useHealth();
  return agent ? (h.threads[agent] ?? null) : null;
};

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
