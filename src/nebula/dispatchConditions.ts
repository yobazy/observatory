import { useSyncExternalStore } from "react";
import { readSettings } from "./client";
import { enabledKinds } from "./harnesses";
import { currentLimits, refreshLimits } from "./limitsLoad";
import type { AgentKind } from "./types";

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
  return { enabled, awayUntil, report: currentLimits() };
}

// A pending task can outlive the visible status bar.
export function checkProviders() {
  if (Date.now() - last < 60_000) return;
  last = Date.now();
  void readSettings().then(enabledKinds, () => []).then((kinds) => {
    enabled = kinds;
    changed();
  });
  if (!currentLimits()?.providers.length || currentLimits()?.providers.some((p) => last - p.updatedAt >= 15 * 60_000))
    void refreshLimits(false);
}
