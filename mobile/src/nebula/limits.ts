// Each paired machine's plan limits (S73, S75: every machine, not only the
// one the app was on), from its `plan_limits` command: read when Home or
// Usage shows, when a machine comes up, when the app comes to the front,
// every 15 minutes while it's open, and on a pull. A machine reads each
// provider at most once per 5 minutes however often it's asked.
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { LimitsReport } from "@shared/nebula/planLimits";
import { conn, errText } from "./client";
import { getApp, subscribe as onApp } from "./store";

const EVERY_MS = 15 * 60_000;

export interface LimitsEntry {
  report: LimitsReport | null;
  error: string | null;
  busy: boolean;
  /** When it was last asked (ms). */
  at: number;
}

const EMPTY: LimitsEntry = { report: null, error: null, busy: false, at: 0 };
let byHost: Record<string, LimitsEntry> = {};
const subs = new Set<() => void>();

const entry = (id: string) => byHost[id] ?? EMPTY;

function put(id: string, change: Partial<LimitsEntry>) {
  byHost = { ...byHost, [id]: { ...entry(id), ...change } };
  subs.forEach((f) => f());
}

/** Ask one machine; `refresh` reads afresh where it allows. */
export async function loadLimits(hostId: string, refresh = true): Promise<void> {
  if (entry(hostId).busy || getApp().live[hostId]?.socket !== "up") return;
  put(hostId, { busy: true, at: Date.now() });
  try {
    put(hostId, { report: await conn(hostId).invoke<LimitsReport>("plan_limits", { refresh }), error: null, busy: false });
  } catch (e) {
    put(hostId, { error: errText(e), busy: false });
  }
}

/** Every paired machine. */
export const loadAllLimits = (refresh = true) => Promise.all(getApp().hosts.map((h) => loadLimits(h.id, refresh)));

/** Every machine's limits, by host id. */
export function useLimits(): Record<string, LimitsEntry> {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => byHost,
  );
}

/** Mount where limits show: asks every machine now (or once it's up), when
 *  the app comes to the front, and every 15 minutes while it's open. */
export function useLimitsWatch() {
  useEffect(() => {
    void loadAllLimits();
    let was: Record<string, string | undefined> = {};
    const seen = () => Object.fromEntries(getApp().hosts.map((h) => [h.id, getApp().live[h.id]?.socket]));
    was = seen();
    const off = onApp(() => {
      const now = seen();
      // A machine came up (or was paired): its limits, now.
      for (const [id, st] of Object.entries(now)) if (st === "up" && was[id] !== "up") void loadLimits(id);
      was = now;
    });
    const front = AppState.addEventListener("change", (s) => s === "active" && void loadAllLimits());
    const t = setInterval(() => {
      if (AppState.currentState !== "active") return;
      for (const h of getApp().hosts) if (Date.now() - entry(h.id).at >= EVERY_MS) void loadLimits(h.id);
    }, 60_000);
    return () => {
      off();
      front.remove();
      clearInterval(t);
    };
  }, []);
}
