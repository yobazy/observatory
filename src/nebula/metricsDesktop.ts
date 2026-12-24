// Workflow metrics on the desktop and in the web build (S79): which views and
// dialogs you use and for how long, a thread opened while it waited on you,
// its terminal opened from the reader, your first answer to it and from
// where, a task's Start to its thread, the daemon's link dropping, errors by
// kind, and what the New task, Add project and update code reports
// (track()). No content: metricsSchema.ts's tokens only. Every 30 s, and
// when the window loses focus, they go to Rust (`metrics_append`): this
// machine's file, and the machine Settings › Privacy names (the first of the
// other machines by default) through an outbox. The web build sends them to
// the server it came from. On unless turned off, which stops it at once.
import { useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getState, subscribe, type State } from "./store.ts";
import type { DesktopPrefs } from "./theme.ts";
import { IS_WEB } from "../web/platform.ts";
import { onAnyInput } from "./taps.ts";
import { onPaneMode, shownMode } from "./pane.ts";
import { parsePeers, type Peer } from "./machines.ts";
import { makeEvent, sessionId, token, type MetricFields, type MetricKind, type MetricsSummary } from "./metricsSchema.ts";
import { MetricsQueue } from "./metricsQueue.ts";
import { Signals, type ThreadSeen } from "./metricsSignals.ts";
import type { Agent } from "./types.ts";

const FLUSH_MS = 30_000;
const base = { app: IS_WEB ? ("web" as const) : ("desktop" as const), sid: sessionId(), v: null as string | null };

export const metricsOn = (prefs: DesktopPrefs) => prefs.keepMetrics !== false;

/** The machine the metrics go to besides this one: the one Settings names,
 *  else the first other machine; none when Settings says this machine only,
 *  and none in the web build (the server it came from keeps them). */
export function metricsHub(prefs: DesktopPrefs): Peer | null {
  if (IS_WEB || prefs.metricsTo === "") return null;
  const peers = parsePeers(prefs.machines);
  return (prefs.metricsTo ? peers.find((p) => p.name === prefs.metricsTo) : peers[0]) ?? null;
}

const queue = new MetricsQueue({
  send: (b) => invoke("metrics_append", { ...b, hub: metricsHub(getState().prefs)?.url ?? null }).then(() => {}),
});

/** Note one thing that happened, when metrics are on. */
export function track(k: MetricKind, n: string, fields?: MetricFields) {
  if (!metricsOn(getState().prefs)) return;
  queue.push(makeEvent(base, k, n, fields));
}

const signals = new Signals(track);

/** A Start made this thread: noted, and its coming on screen timed. */
export function trackStart(agentId: string | null, kind: string) {
  track("action", "task.start", { ok: true, kind });
  if (agentId) signals.taskStarted(agentId);
}

/** Dialogs that count as screens (New task, Add project), newest on top. */
let overlays: string[] = [];
let focused = typeof document === "undefined" || document.hasFocus();
let sync = () => {};

/** While mounted, `name` is the screen you're on (a dialog over the view). */
export function useMetricsScreen(name: string) {
  useEffect(() => {
    overlays = [...overlays, name];
    sync();
    return () => {
      const i = overlays.lastIndexOf(name);
      overlays = overlays.filter((_, j) => j !== i);
      sync();
    };
  }, [name]);
}

function selectedAgent(s: State): Agent | null {
  const sel = s.selectedSession;
  return sel && "Agent" in sel ? (s.agents[sel.Agent] ?? null) : null;
}

/** The view on screen: a dialog over it, the view, or in the threads view
 *  the open thread's reader or terminal (a shell is a shell). */
function screenOf(s: State): string {
  if (overlays.length) return overlays[overlays.length - 1];
  if (s.view !== "sessions") return s.view;
  const sel = s.selectedSession;
  if (!sel) return "sessions";
  if ("Terminal" in sel) return "shell";
  return shownMode() === "read" ? "reader" : "terminal";
}

const seen = (a: Agent): ThreadSeen => ({ key: a.id, waiting: a.status === "needs_feedback", since: a.status_changed_at });

/** Start noting, once at launch. */
export function startMetrics(): () => void {
  let wasOn = metricsOn(getState().prefs);
  let connected = false;
  queue.setOn(wasOn);
  // What's noted before it answers goes without a version.
  void getVersion().then(
    (v) => void (base.v = token(v)),
    () => {},
  );
  sync = () => {
    const s = getState();
    const next = focused ? screenOf(s) : null;
    const from = signals.screen;
    signals.setScreen(next);
    if (!next) return;
    const agent = selectedAgent(s);
    if (agent && (next === "reader" || next === "terminal")) signals.threadShown(seen(agent), next, from);
    else signals.threadHidden();
  };
  const offStore = subscribe(() => {
    const s = getState();
    const on = metricsOn(s.prefs);
    if (on !== wasOn) {
      wasOn = on;
      queue.setOn(on);
      // Off stops sending at once: what waited for the other machine goes too.
      if (!on && !IS_WEB) void invoke("metrics_off").catch(() => {});
    }
    if (s.loaded) signals.firstContent(Math.round(performance.now()));
    const up = s.link.state === "connected";
    connected ||= up;
    if (connected) signals.link("-", up);
    sync();
  });
  const offPane = onPaneMode(() => sync());
  const offInput = onAnyInput((session, data) => {
    if (!("Agent" in session)) return;
    const s = getState();
    const a = s.agents[session.Agent];
    if (!a) return;
    const typed = signals.screen === "terminal" && selectedAgent(s)?.id === a.id;
    signals.input(seen(a), data, typed ? "terminal" : "reader");
  });
  const flush = () => void queue.flush();
  const onFocus = () => {
    focused = true;
    sync();
  };
  const onBlur = () => {
    focused = false;
    sync();
    flush();
  };
  const onHidden = () => document.visibilityState === "hidden" && onBlur();
  // The screen that's up, its window in front or not.
  const failed = (kind: string) => track("error", "js", { kind, from: screenOf(getState()) });
  const onError = () => failed("uncaught");
  const onRejection = () => failed("rejection");
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onHidden);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("pagehide", flush);
  const timer = setInterval(flush, FLUSH_MS);
  sync();
  return () => {
    offStore();
    offPane();
    offInput();
    clearInterval(timer);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onHidden);
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("pagehide", flush);
    flush();
  };
}

/** Send what waits now, giving up after 2 s (before a restart). */
export function flushMetrics(): Promise<void> {
  return Promise.race([queue.flush().then(() => {}), new Promise<void>((r) => setTimeout(r, 2000))]);
}

/** What pc counted, for the Metrics view: from the machine the metrics go
 *  to, else (or when it can't be reached) this machine's own. */
export function metricsSummary(days: number, filter: { app?: string | null; machine?: string | null } = {}): Promise<MetricsSummary> {
  return invoke<MetricsSummary>("metrics_summary", {
    days,
    app: filter.app ?? null,
    machine: filter.machine ?? null,
    hub: metricsHub(getState().prefs)?.url ?? null,
  });
}
