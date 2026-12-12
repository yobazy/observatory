// The current machine's plan limits (S73), from its `plan_limits` command:
// read when Home or Usage shows, when the app comes to the front, every 15
// minutes while it's open, and on a pull. The machine reads each provider
// at most once per 5 minutes however often it's asked. Kept per machine, so
// switching shows that machine's, not the last one's.
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { LimitsReport } from "@shared/nebula/planLimits";
import { errText, invoke } from "./client";
import { getApp, subscribe as onApp } from "./store";

const EVERY_MS = 15 * 60_000;

interface Entry {
  report: LimitsReport | null;
  error: string | null;
  busy: boolean;
  /** When it was last asked (ms). */
  at: number;
}

const EMPTY: Entry = { report: null, error: null, busy: false, at: 0 };
const byHost = new Map<string, Entry>();
const subs = new Set<() => void>();

const hostId = () => getApp().host?.id ?? "";
const entry = (id: string) => byHost.get(id) ?? EMPTY;

function put(id: string, change: Partial<Entry>) {
  byHost.set(id, { ...entry(id), ...change });
  subs.forEach((f) => f());
}

/** Ask the current machine; `refresh` reads afresh where it allows. */
export async function loadLimits(refresh = true): Promise<void> {
  const id = hostId();
  if (!id || entry(id).busy || getApp().socket !== "up") return;
  put(id, { busy: true, at: Date.now() });
  try {
    put(id, { report: await invoke<LimitsReport>("plan_limits", { refresh }), error: null, busy: false });
  } catch (e) {
    put(id, { error: errText(e), busy: false });
  }
}

/** The current machine's limits. */
export function useLimits(): Entry {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      const off = onApp(f);
      return () => {
        subs.delete(f);
        off();
      };
    },
    () => entry(hostId()),
  );
}

/** Mount where limits show: asks now (or once connected), when the app
 *  comes to the front, and every 15 minutes while it's open. */
export function useLimitsWatch() {
  useEffect(() => {
    const due = () => Date.now() - entry(hostId()).at >= EVERY_MS;
    void loadLimits();
    let was = getApp().socket;
    let host = hostId();
    const off = onApp(() => {
      const { socket } = getApp();
      // Connected, or switched machine: this machine's, now.
      if ((socket === "up" && was !== "up") || hostId() !== host) void loadLimits();
      was = socket;
      host = hostId();
    });
    const front = AppState.addEventListener("change", (s) => s === "active" && void loadLimits());
    const t = setInterval(() => AppState.currentState === "active" && due() && void loadLimits(), 60_000);
    return () => {
      off();
      front.remove();
      clearInterval(t);
    };
  }, []);
}
