import { useSyncExternalStore } from "react";
import { allBatches } from "./batch";
import { readSettings } from "./client";
import { startsOf } from "./dispatchPolicy";
import { enabledKinds } from "./harnesses";
import { currentLimits, refreshLimits } from "./limitsLoad";
import type { AgentKind } from "./types";

// Only live checks can release a dependency. The persisted receipt is for
// history, not an authority to start work after reopening the app.
export const checked = new Map<string, number>();
export function verifiedNow() {
  const now = Date.now();
  return new Set([...checked].filter(([, at]) => now >= at && now - at < 60_000).map(([id]) => id));
}

const key = "observatory.dispatch.awayUntil";
let awayUntil = 0;
try { awayUntil = Number(localStorage.getItem(key)) || 0; } catch { /* session only */ }
let enabled: AgentKind[] = [];
let last = 0;
const listeners = new Set<() => void>();
let revision = 0;
function changed() {
  revision++;
  listeners.forEach((fn) => fn());
}
export function useConditionsVersion() {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, () => revision);
}
export function setAwayUntil(value: number) {
  awayUntil = value;
  try { localStorage.setItem(key, String(value)); } catch { /* session only */ }
  changed();
}
export function conditions() {
  return { enabled, awayUntil, verified: verifiedNow(), report: currentLimits(), started: startsOf(allBatches().flatMap((b) => b.tasks)) };
}

// A pending task can outlive the visible status bar.
export function checkProviders() {
  if (Date.now() - last < 60_000) return;
  last = Date.now();
  void readSettings().then(enabledKinds, () => []).then((kinds) => {
    enabled = kinds;
    changed();
  });
  // A real read: a cached one never gets newer, and nothing else asks while the
  // window is hidden. The server reads each provider at most once per 5 minutes.
  if (!currentLimits()?.providers.length || currentLimits()?.providers.some((p) => last - p.updatedAt >= 15 * 60_000))
    void refreshLimits(true);
}
