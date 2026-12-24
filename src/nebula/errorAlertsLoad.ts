// The error alerts on the desktop and the web (S180): asked of the machine
// that holds the metrics every few minutes, for Home and Metrics, and one Mac
// notification an alert. The web page doesn't notify: its server pushes.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB } from "../web/platform";
import { alertLine, alertTitle, readAlerts, type ErrorAlert } from "./errorAlerts";
import { metricsHub, metricsOn } from "./metricsDesktop";
import { notify } from "./notify";
import { isQuietNow } from "./quiet";
import { getState } from "./store";

const EVERY_MS = 5 * 60_000;
const TOLD = "observatory.alertsTold";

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
    // Only the ones still open: the rest won't come back under their id.
    localStorage.setItem(TOLD, JSON.stringify(alerts.map((a) => a.id)));
  } catch {
    // Without storage it may be told again after a restart.
  }
}

async function look() {
  if (!metricsOn(getState().prefs)) return set([]);
  try {
    set(readAlerts(await invoke<unknown>("metrics_alerts", { hub: hub() })));
    tell();
  } catch {
    // Away, or an older server: what's known stays.
  }
}

/** Mount once: keeps them read. */
export function useErrorAlertWatch() {
  useEffect(() => {
    // After the first content: nothing waits for it.
    const first = setTimeout(look, 10_000);
    const timer = setInterval(look, EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
}

/** The alerts not put away; read again when a page showing them opens. */
export function useErrorAlerts(): ErrorAlert[] {
  useEffect(() => void look(), []);
  return useSyncExternalStore(onChange, () => alerts);
}

/** Put one away, here at once and on every device. */
export async function putAlertAway(id: string) {
  const was = alerts;
  set(alerts.filter((a) => a.id !== id));
  try {
    await invoke("metrics_alert_away", { id, hub: hub() });
  } catch {
    set(was);
  }
}
