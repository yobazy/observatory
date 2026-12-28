// The error alerts on the desktop and the web (S180): asked of the machine
// that holds the metrics every few minutes, for Home and Metrics, and one Mac
// notification an alert. The web page doesn't notify: its server pushes.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB } from "../web/platform";
import { alertLine, alertTitle, fixOf, readAlerts, type ErrorAlert } from "./errorAlerts";
import { Kept } from "./kept";
import { whenPrefsIn } from "./landed";
import { metricsHub, metricsOn } from "./metricsDesktop";
import { notify } from "./notify";
import { isQuietNow } from "./quiet";
import { getState } from "./store";
import type { Agent } from "./types";

const EVERY_MS = 5 * 60_000;
const TOLD = "observatory.alertsTold";
/** Ids kept of those told of. */
const KEPT = 50;

let alerts: ErrorAlert[] = [];
const subs = new Set<() => void>();
const onChange = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
function set(next: ErrorAlert[]) {
  if (JSON.stringify(next) === JSON.stringify(alerts)) return;
  alerts = next;
  subs.forEach((f) => f());
}

const hub = () => metricsHub(getState().prefs)?.url ?? null;

function told(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(TOLD) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Those not notified of here yet; not in the quiet hours, when they wait. */
function tell() {
  if (IS_WEB || isQuietNow()) return;
  const before = told();
  for (const a of alerts) if (!before.includes(a.id)) void notify(alertTitle(a), alertLine(a));
  try {
    // One missing from this answer may be back in the next: another machine's.
    const ids = [...new Set([...before, ...alerts.map((a) => a.id)])];
    localStorage.setItem(TOLD, JSON.stringify(ids.slice(-KEPT)));
  } catch {
    // Without storage it may be told again after a restart.
  }
}

let turn = 0;
async function look() {
  const mine = ++turn;
  if (!metricsOn(getState().prefs)) return set([]);
  try {
    const got = readAlerts(await invoke<unknown>("metrics_alerts", { hub: hub() }));
    // Asked again since, maybe of another machine: that answer counts.
    if (mine !== turn) return;
    set(got);
    tell();
  } catch {
    // Away, or an older server: what's known stays.
  }
}

/** Asked once the prefs say which machine has them, and whether to at all. */
export const lookNow = () => whenPrefsIn(() => void look());

/** Mount once: keeps them read. */
export function useErrorAlertWatch() {
  useEffect(() => {
    // After the first content: nothing waits for it.
    const first = setTimeout(lookNow, 10_000);
    const timer = setInterval(lookNow, EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
}

/** The alerts not put away; read again when a page showing them opens. */
export function useErrorAlerts(): ErrorAlert[] {
  useEffect(lookNow, []);
  return useSyncExternalStore(onChange, () => alerts);
}

/** The thread found fixing each alert, by alert. */
const fixes = new Kept<Record<string, string>>("observatory.alertFixes", (raw) => {
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
});

/** The thread fixing each alert, by alert, remembered once it's found. */
export function useFixes(alerts: ErrorAlert[], agents: Record<string, Agent>): Record<string, Agent | null> {
  const known = fixes.use();
  const found = useMemo(() => Object.fromEntries(alerts.map((a) => [a.id, fixOf(a, Object.values(agents), known[a.id])])), [alerts, agents, known]);
  useEffect(() => {
    const news = Object.entries(found).flatMap(([id, t]) => (t && t.id !== known[id] ? [[id, t.id] as const] : []));
    if (news.length) fixes.set((all) => Object.fromEntries([...Object.entries(all).filter(([k]) => !news.some(([id]) => id === k)), ...news].slice(-KEPT)));
  }, [found, known]);
  return found;
}

/** Put one away, here at once and on every device. */
export async function putAlertAway(id: string) {
  const was = alerts;
  // An answer on its way still has it.
  turn++;
  set(alerts.filter((a) => a.id !== id));
  try {
    await invoke("metrics_alert_away", { id, hub: hub() });
  } catch {
    set(was);
  }
}
