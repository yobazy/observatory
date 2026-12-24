// One small external store for the app: every paired machine's world, its
// socket's state, what it said at /hello and its desktop's prefs (S75: all
// of them at once, no "current machine"), the machine list, and the
// origins S69 groups projects by. React reads it with useApp().
import { useCallback, useContext, useMemo, useRef, useSyncExternalStore } from "react";
import type { Host } from "@/api/hosts";
import type { Hello } from "@/api/api";
import { BLANK, isOnline, type Live } from "@shared/hub/fleet";
import type { Prefs } from "./home";
import type { Origin } from "./projectGroups";
import { GateContext, through } from "./asleep";

/** One machine, as the phone knows it now. */
export interface HostLive extends Live {
  /** What it said at `/hello`: its name and features (dictation, Apple
   *  notifications). Null until it answers. */
  hello: Hello | null;
  /** Its desktop's ordering prefs, quick commands and project icons. */
  prefs: Prefs;
}

export interface AppState {
  /** By host id. */
  live: Record<string, HostLive>;
  hosts: Host[];
  /** The hosts list has been read from the keychain. */
  booted: boolean;
  /** A project to scroll to and mark a while: one just added ("Added"),
   *  or opened from elsewhere. */
  focus: { hostId: string; projectId: string; note: string } | null;
  /** Where each machine's projects were cloned from, by originKey. */
  origins: Record<string, Origin>;
  /** The machine last picked to run something on: New task's and Add
   *  project's default. */
  lastHost: string | null;
}

export const NO_LIVE: HostLive = { ...BLANK, hello: null, prefs: {} };

let state: AppState = { live: {}, hosts: [], booted: false, focus: null, origins: {}, lastHost: null };
const subs = new Set<() => void>();

export const getApp = () => state;

export function setApp(change: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const next = typeof change === "function" ? change(state) : change;
  state = { ...state, ...next };
  subs.forEach((fn) => fn());
}

export function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

/** In a tab that's out of sight, what it was when it last was in sight (asleep.ts). */
export function useApp<T>(pick: (s: AppState) => T): T {
  const gate = useContext(GateContext);
  const last = useRef<{ v: T } | null>(null);
  const hear = useCallback((fn: () => void) => (gate ? gate.hear(subscribe, fn) : subscribe(fn)), [gate]);
  const read = () => through(gate, last, () => pick(state));
  return useSyncExternalStore(hear, read, read);
}

/** One machine's state; a blank one for a machine not (yet) known. */
export const liveOf = (s: Pick<AppState, "live">, hostId: string | null | undefined): HostLive => (hostId && s.live[hostId]) || NO_LIVE;

/** Change one machine's own part (its hello, its prefs). */
export function setLive(hostId: string, change: Partial<HostLive>) {
  setApp((a) => ({ live: { ...a.live, [hostId]: { ...liveOf(a, hostId), ...change } } }));
}

export const hostOf = (s: Pick<AppState, "hosts">, hostId: string | null | undefined): Host | null => s.hosts.find((h) => h.id === hostId) ?? null;

/** Its socket is up and its daemon answers. */
export const online = (s: Pick<AppState, "live">, hostId: string) => isOnline(s.live[hostId]);

/** How each machine's socket stands ("up", "down"…), and nothing more: for
 *  what only marks a machine as reached, so its threads moving don't draw it. */
export const useSockets = (): Record<string, HostLive["socket"] | undefined> => {
  const says = useApp((s) => JSON.stringify(Object.fromEntries(Object.entries(s.live).map(([id, l]) => [id, l.socket]))));
  return useMemo(() => JSON.parse(says) as Record<string, HostLive["socket"] | undefined>, [says]);
};

let prefs: Record<string, Prefs> = {};
/** Every machine's prefs, the same object until one of them changes. */
export function prefsAcross(s: Pick<AppState, "live">): Record<string, Prefs> {
  const ids = Object.keys(s.live);
  if (ids.length !== Object.keys(prefs).length || ids.some((id) => prefs[id] !== s.live[id].prefs)) prefs = Object.fromEntries(ids.map((id) => [id, s.live[id].prefs]));
  return prefs;
}

export const useLive = (hostId: string | null | undefined) => useApp((s) => liveOf(s, hostId));
export const useWorld = (hostId: string | null | undefined) => useApp((s) => liveOf(s, hostId).world);
export const useHost = (hostId: string | null | undefined) => useApp((s) => hostOf(s, hostId));
