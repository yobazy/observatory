// One small external store for the app: the daemon's World, the socket's
// state and the desktop's ordering prefs. React reads it with useApp().
import { useSyncExternalStore } from "react";
import type { SocketState } from "@/api/socket";
import type { Host } from "@/api/hosts";
import type { Hello } from "@/api/api";
import { EMPTY, type World } from "./reducer";
import type { Prefs } from "./home";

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
  /** A project just added, for Home to scroll to and mark. */
  focus: string | null;
}

let state: AppState = { world: EMPTY, socket: "down", reason: "", downSince: null, prefs: {}, host: null, hosts: [], hello: null, booted: false, focus: null };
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
