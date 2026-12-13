// The plans' usage limits for the bottom bar (S73): read from `plan_limits`
// (src-tauri limits/) on start, when the window comes to the front, and
// every 15 minutes while it's in front; the server reads each provider at
// most once per 5 minutes however often it's asked, and backs off on
// failures. The preview (`npm run dev`) shows fixed limits instead.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import type { LimitsReport } from "./planLimits.ts";

const EVERY_MS = 15 * 60_000;

interface Limits {
  report: LimitsReport | null;
  /** Why the last ask failed outright (no command, no server). */
  error: string | null;
  /** An ask is out. */
  busy: boolean;
}

let state: Limits = { report: null, error: null, busy: false };
const subs = new Set<() => void>();
const set = (next: Partial<Limits>) => {
  state = { ...state, ...next };
  subs.forEach((f) => f());
};

let lastAsked = 0;

/** Ask for the limits; `refresh` reads afresh where the server allows. */
export async function refreshLimits(refresh = true): Promise<void> {
  if (state.busy) return;
  lastAsked = Date.now();
  set({ busy: true });
  try {
    const report = isPreview() ? (await import("./mockLimits")).mockLimits(Date.now()) : await invoke<LimitsReport>("plan_limits", { refresh });
    set({ report, error: null, busy: false });
  } catch (e) {
    set({ error: String(e), busy: false });
  }
}

export function useLimits(): Limits {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

/** Mount once (the status bar): asks on start, on focus, and every 15
 *  minutes while the window is in front. */
export function useLimitsPolling() {
  useEffect(() => {
    void refreshLimits();
    const focus = () => void refreshLimits();
    const t = setInterval(() => {
      if (document.hasFocus() && Date.now() - lastAsked >= EVERY_MS) void refreshLimits();
    }, 60_000);
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", focus);
    };
  }, []);
}
