// One small external store for the app: the daemon's World, the socket's
// state and the desktop's ordering prefs. React reads it with useApp().
import { useSyncExternalStore } from "react";
import type { SocketState } from "@/api/socket";
import type { Host } from "@/api/hosts";
import type { Hello } from "@/api/api";
import { EMPTY, type World } from "./reducer";
import type { Prefs } from "./home";
import type { Remote } from "./quiet";
import type { Origin } from "./projectGroups";

export interface AppState {
  world: World;
  socket: SocketState;
  /** Why the socket or daemon link is down, in the server's words. */
  reason: string;
  /** When the socket last went down, for the offline bar's grace period. */
  downSince: number | null;
  prefs: Prefs;
  host: Host | null;
  hosts: Host[];
  /** What the current machine said at `/hello`: its name and features
   *  (dictation, Apple notifications). Null until it answers. */
  hello: Hello | null;
  /** The hosts list has been read from the keychain. */
  booted: boolean;
  /** A project to scroll Home to and mark a while: one just added
   *  ("Added"), or opened from Projects. */
  focus: { id: string; note: string } | null;
  /** The other paired machines, over their quiet connections (quiet.ts). */
  remotes: Record<string, Remote>;
  /** Where each machine's projects were cloned from, by originKey. */
  origins: Record<string, Origin>;
}

let state: AppState = { world: EMPTY, socket: "down", reason: "", downSince: null, prefs: {}, host: null, hosts: [], hello: null, booted: false, focus: null, remotes: {}, origins: {} };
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

export function useApp<T>(pick: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state), () => pick(state));
}
