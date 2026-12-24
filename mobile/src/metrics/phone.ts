// The phone's workflow metrics (S79): the screens you use and for how long
// (expo-router's routes by pattern), a thread opened while it waited on you,
// its terminal opened from the reader, your first answer to it and from
// where, a Start to its thread, each machine's link dropping and coming
// back, the first content after launch, errors by kind, and what the action
// modules note (track.ts). No content: metricsSchema.ts's tokens only.
// Queued on the phone (at most 2000, kept across launches) and sent every
// 30 s and on going to the background, over its socket, to one paired
// machine: the one Settings › App picks, else the first. On unless turned
// off, which drops what waits and stops at once.
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Application from "expo-application";
import { useGlobalSearchParams, useSegments } from "expo-router";
import { isToken, makeEvent, sessionId, token, type MetricFields, type MetricKind } from "@shared/nebula/metricsSchema";
import { MetricsQueue, type QueueSaved } from "@shared/nebula/metricsQueue";
import { Signals, type ThreadSeen } from "@shared/nebula/metricsSignals";
import type { Agent } from "@shared/nebula/types";
import { getApp, liveOf, subscribe } from "@/nebula/store";
import { conn } from "@/nebula/client";
import { onAnyHostInput } from "@/nebula/hostClient";
import { findLeads } from "@/nebula/leads";
import { listen } from "./track";
import { screenOf, threadOn } from "./screens";
import { kindOf } from "@/nebula/previewFiles";

const PREFS_KEY = "observatory.metrics";
const QUEUE_KEY = "observatory.metrics.queue";
const FLUSH_MS = 30_000;
const startedAt = Date.now();

export interface MetricsPrefs {
  on: boolean;
  /** The paired machine they go to; null is the first. */
  to: string | null;
}

let prefs: MetricsPrefs = { on: true, to: null };
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

const version = Application.nativeApplicationVersion;
const base = { app: "phone" as const, sid: sessionId(), v: isToken(version) ? version : null };

/** The machine they go to: the one picked, if it's still paired, else the first. */
export function metricsHost(): string | null {
  const hosts = getApp().hosts;
  return (hosts.find((h) => h.id === prefs.to) ?? hosts[0])?.id ?? null;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saved: QueueSaved | null = null;
const queue = new MetricsQueue({
  send: async (batch) => {
    const hostId = metricsHost();
    if (!hostId) throw new Error("No machine to send to.");
    await conn(hostId).invoke("metrics_append", { ...batch });
  },
  // A batch made or sent is kept at once, so one sent again after a restart
  // keeps its id and pc takes it once; new events a second later, so a
  // burst is written once.
  save: (s, now) => {
    saved = s;
    const write = () => {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      void AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(saved)).catch(() => {});
    };
    if (now) write();
    else saveTimer ??= setTimeout(write, 1000);
    changed();
  },
});

/** A machine's name as a token, for the events about it. */
function machineOf(hostId: string): string | undefined {
  const a = getApp();
  const host = a.hosts.find((h) => h.id === hostId);
  return token(liveOf(a, hostId).hello?.name ?? host?.machine ?? host?.name) ?? undefined;
}

function push(k: MetricKind, n: string, fields: MetricFields = {}) {
  if (prefs.on) queue.push(makeEvent(base, k, n, fields));
}

const signals = new Signals(push);

const seen = (hostId: string, a: Agent | undefined, key: string): ThreadSeen => ({
  key,
  waiting: a?.status === "needs_feedback",
  since: a?.status_changed_at ?? 0,
  m: machineOf(hostId),
});

/** The route on screen, for when the app comes back to the front. */
let current: string | null = null;
let active = AppState.currentState !== "background";
/** When the app last came to the front: its sockets coming back then aren't reconnects. */
let resumedAt = 0;
const RESUME_GRACE_MS = 10_000;

function navigated(segments: readonly string[], params: Record<string, unknown>) {
  const hostId = typeof params.host === "string" ? params.host : null;
  const id = typeof params.id === "string" ? params.id : null;
  const l = hostId ? liveOf(getApp(), hostId) : null;
  const lead = !!l && !!id && findLeads(l.world, { roster: l.prefs.leadRoster, top: l.prefs.topLead }).some((x) => x.agentId === id);
  const name = screenOf(segments, { kind: typeof params.kind === "string" ? params.kind : null, lead });
  const from = current;
  current = name;
  if (!active) return;
  signals.setScreen(name);
  // A file previewed (S81), by its kind, never its name.
  if (name === "preview" && typeof params.path === "string") push("action", "preview.open", { kind: kindOf(params.path), from: from ?? undefined, m: hostId ? machineOf(hostId) : undefined });
  const t = threadOn(name, params);
  if (t) signals.threadShown(seen(t.hostId, liveOf(getApp(), t.hostId).world.agents[t.id], t.key), t.on, from);
  else signals.threadHidden();
}

/** In the app's frame: each route as you move between them. */
export function useMetricsNav() {
  const segments = useSegments();
  const params = useGlobalSearchParams();
  const key = [segments.join("/"), params.host, params.id, params.kind].join("|");
  useEffect(() => {
    navigated(segments, params);
    // The route's own parts are what changes it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

let started = false;

/** Start noting, once at launch (boot.ts). */
export function startMetrics() {
  if (started) return;
  started = true;
  listen({
    track: (k, n, f, hostId) => push(k, n, { ...f, m: f.m ?? (hostId ? machineOf(hostId) : undefined) }),
    taskStarted: (key) => signals.taskStarted(key),
    flush: () => queue.flush().then(() => {}),
    where: () => current,
  });
  void Promise.all([AsyncStorage.getItem(PREFS_KEY), AsyncStorage.getItem(QUEUE_KEY)]).then(
    ([p, q]) => {
      try {
        const read = JSON.parse(p ?? "{}") as Partial<MetricsPrefs>;
        prefs = { on: read.on !== false, to: typeof read.to === "string" ? read.to : null };
      } catch {
        // Unreadable prefs: the defaults.
      }
      queue.setOn(prefs.on);
      try {
        if (prefs.on) queue.restore(JSON.parse(q ?? "null") as QueueSaved | null);
      } catch {
        // A queue that can't be read is dropped.
      }
      changed();
    },
    () => {},
  );

  // Each machine's link, the first content, and a machine removing this phone.
  const was: Record<string, string> = {};
  subscribe(() => {
    const a = getApp();
    if (Object.values(a.live).some((l) => l.world.loaded)) signals.firstContent(Date.now() - startedAt);
    if (!active) return;
    const settling = Date.now() - resumedAt < RESUME_GRACE_MS;
    for (const [id, l] of Object.entries(a.live)) {
      if (was[id] === l.socket) continue;
      was[id] = l.socket;
      if (settling) continue;
      const m = machineOf(id) ?? "-";
      if (l.socket === "up") signals.link(m, true);
      else if (l.socket === "down") signals.link(m, false);
      else if (l.socket === "revoked") push("error", "socket", { kind: "revoked", m: machineOf(id) });
    }
  });

  onAnyHostInput((hostId, session, data) => {
    if (!("Agent" in session)) return;
    const a = liveOf(getApp(), hostId).world.agents[session.Agent];
    if (!a) return;
    signals.input(seen(hostId, a, `${hostId}/${a.id}`), data, current === "terminal" ? "terminal" : "reader");
  });

  AppState.addEventListener("change", (s) => {
    if (s === "background") {
      active = false;
      signals.setScreen(null);
      // Its sockets close now on purpose: not drops.
      signals.forgetLinks();
      void queue.flush();
    } else if (s === "active" && !active) {
      active = true;
      resumedAt = Date.now();
      signals.setScreen(current);
    }
  });
  setInterval(() => void queue.flush(), FLUSH_MS);

  const errors = (globalThis as { ErrorUtils?: { getGlobalHandler(): (e: unknown, fatal?: boolean) => void; setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void } }).ErrorUtils;
  if (errors) {
    const before = errors.getGlobalHandler();
    errors.setGlobalHandler((e, fatal) => {
      push("error", "js", { kind: fatal ? "fatal" : "uncaught", from: current ?? undefined });
      before(e, fatal);
    });
  }
}

/** Settings › App's switch and machine. Off drops what waits at once. */
export function setMetricsPrefs(next: Partial<MetricsPrefs>) {
  prefs = { ...prefs, ...next };
  queue.setOn(prefs.on);
  void AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs)).catch(() => {});
  changed();
}

const snapshot = () => ({ ...prefs, waiting: queue.size });
let last = snapshot();
const read = () => {
  const now = snapshot();
  if (now.on !== last.on || now.to !== last.to || now.waiting !== last.waiting) last = now;
  return last;
};

export function useMetricsPrefs(): MetricsPrefs & { waiting: number } {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    read,
    read,
  );
}
