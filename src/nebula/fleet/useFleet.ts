// The paired machines in the Mac app (S76): one RemoteFleet for the window,
// following `pairedMachines` in the prefs, its machines' worlds grouped with
// this Mac's own by project for the sidebar. Only the Mac app: the web build
// is already one machine's page, and the browser preview has no Tauri.
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../client";
import { getState, subscribe, useAppState } from "../store";
import { savePrefs } from "../theme";
import { IS_WEB } from "../../web/platform";
import type { WsLike } from "../../hub/socket.ts";
import { pairedTwice, RemoteFleet, remoteSocket, type HelloAnswer, type PairedMachine, type RemoteMachine } from "./remote.ts";
import { Origins } from "./origins.ts";
import { LOCAL, localMachine, type FleetMachine } from "./local.ts";
import { acrossMachines, NONE, type Across } from "./across.ts";

let machines: RemoteMachine[] = [];
const listeners = new Set<() => void>();
let fleet: RemoteFleet | null = null;
let origins: Origins | null = null;

const on = () => !IS_WEB && !isPreview();

function start() {
  if (fleet || !on()) return;
  const f = new RemoteFleet({
    hello: (url) => invoke<HelloAnswer>("machine_hello", { url }),
    token: (url) => invoke<string | null>("machine_token", { url }),
    socket: (url, token) => remoteSocket(url, token, (u, protocols) => new WebSocket(u, protocols) as unknown as WsLike),
    onChange: (m) => {
      machines = m;
      listeners.forEach((l) => l());
    },
  });
  fleet = f;
  origins = new Origins((hostId, cmd, args) => (hostId === LOCAL ? invoke<string | null>(cmd, args) : f.invoke<string | null>(hostId, cmd, args)), localStorage);
  let last: PairedMachine[] | undefined | null = null;
  const follow = () => {
    const paired = getState().prefs.pairedMachines;
    if (paired === last) return;
    last = paired;
    f.sync(paired ?? []);
    origins?.keepOnly(new Set([LOCAL, ...(paired ?? []).map((m) => m.id)]));
  };
  follow();
  subscribe(follow);
  // Back at the window: try the machines not reached, at once.
  window.addEventListener("focus", () => f.recheck());
}

/** The paired machines and how each is reached. */
export function useRemoteMachines(): RemoteMachine[] {
  start();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => machines,
  );
}

// One object, so React sees the same snapshot each time it asks.
const NO_ORIGINS = {};
const noOrigins = () => NO_ORIGINS;
const noSubscribe = () => () => {};

/** A machine's world as the grouping reads it; a machine never reached has none. */
const asMachine = (m: RemoteMachine): FleetMachine => ({ hostId: m.machine.id, name: m.machine.name, world: m.live.world, online: m.online });

let memo: { keys: unknown[]; value: Across } | null = null;

/** The last grouping, while nothing it's made from changed: every row
 *  that asks shares one. */
function cached(keys: unknown[], make: () => Across): Across {
  if (memo && memo.keys.every((k, i) => k === keys[i])) return memo.value;
  memo = { keys, value: make() };
  return memo.value;
}

/** This Mac's projects and the paired machines', grouped by project. */
export function useAcross(): Across {
  const remotes = useRemoteMachines();
  const s = useAppState();
  const known = useSyncExternalStore(origins ? (l) => origins!.subscribe(l) : noSubscribe, origins ? () => origins!.get() : noOrigins);
  if (!remotes.length) return NONE;
  return cached([s.projects, s.worktrees, s.agents, s.link, s.loaded, s.prefs, remotes, known], () => {
    // A machine not reached shows as last seen, greyed; one that removed
    // this Mac doesn't show at all.
    // One machine paired twice (two addresses) shows once, as its first.
    const twice = pairedTwice(remotes);
    const seen = new Set<string>();
    const first = (m: RemoteMachine) => {
      const name = m.helloName?.toLowerCase() ?? "";
      if (!twice.has(m.machine.id)) return true;
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    };
    const others = remotes.filter((m) => m.live.world.loaded && m.status !== "revoked" && first(m)).map(asMachine);
    if (!others.length) return NONE;
    const local = localMachine(s);
    // Where each project came from, asked once: the grouping is redone as
    // each answer comes in.
    queueMicrotask(() => origins?.want([local, ...others]));
    return acrossMachines(local, others, known);
  });
}

/** Pair with the machine at `url` using the code its `observatory pair`
 *  showed; an entry for the same address is paired again in place. */
export async function pairMachine(url: string, code: string): Promise<PairedMachine> {
  const got = await invoke<{ name: string; device: string }>("pair_machine", { url, code });
  const prefs = getState().prefs;
  const list = prefs.pairedMachines ?? [];
  const was = list.find((m) => m.url === url);
  const entry: PairedMachine = { id: was?.id ?? `m-${Date.now().toString(36)}`, name: got.name || was?.name || url, url, device: got.device };
  await savePrefs({ ...prefs, pairedMachines: was ? list.map((m) => (m.id === was.id ? entry : m)) : [...list, entry] });
  fleet?.recheck(entry.id);
  return entry;
}

/** Unpair: that machine is asked to drop this Mac, and the token goes. */
export async function removeMachine(id: string): Promise<void> {
  const prefs = getState().prefs;
  const m = prefs.pairedMachines?.find((x) => x.id === id);
  if (!m) return;
  await invoke("forget_machine", { url: m.url, device: m.device ?? null }).catch(() => undefined);
  const rest = (prefs.pairedMachines ?? []).filter((x) => x.id !== id);
  await savePrefs({ ...prefs, pairedMachines: rest.length ? rest : undefined });
}

/** Try a machine again now. */
export const recheckMachine = (id?: string) => fleet?.recheck(id);

/** Open a thread on another machine: its page, in its own window, on the
 *  thread (S48's link). Its transcript, reply, terminal, git and files work
 *  there through that machine's own server. */
export function openRemoteThread(hostId: string, agentId: string) {
  const m = getState().prefs.pairedMachines?.find((x) => x.id === hostId);
  if (m) void invoke("open_machine", { name: m.name, url: m.url, thread: agentId });
}
