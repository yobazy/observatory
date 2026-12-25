// The Mac app's connections to the other machines (S44): one to each
// machine in Settings › Machines, to its `observatory serve` `/ws` (the S40
// commands, over src/web/socket.ts with its ping and backoff), beside this
// Mac's own daemon. Each asks its server to connect to that machine's daemon,
// and its Snapshot, changes and terminal output join the store, tagged with
// the machine (remote.ts). Commands about its things go back over it
// (routedCore.ts, remoteRoute.ts).
//
// A lost connection keeps the machine's rows, greyed, with when it went
// ("pc unreachable since 14:02") and a Retry; the socket comes back on its own
// meanwhile, and a fresh Snapshot takes their place.
//
// The socket gets past its server's page check by this app's own origin, or,
// for a machine this Mac is paired with (S76), by this Mac's token, offered
// as the subprotocol `bearer.<token>` (serve/auth.rs): that works from a dev
// build too, whose page isn't `tauri://localhost`. The owner check comes first
// either way.
import { hubSocket, socketUrl, type HubSocket } from "../web/socket";
import { IS_WEB } from "../web/platform";
import { flash, getState, setState, subscribe } from "./store";
import { handle, isPreview, ptyIn, request } from "./client";
import { invoke } from "@tauri-apps/api/core";
import { machineList, peersText, type Peer } from "./machines";
import { savePrefs } from "./theme";
import { placeSnapshot, type HubLink } from "./remote";
import { machineOfPath, routeIndex, routeOf, type RouteIndex } from "./remoteRoute";
import { routeInvokes } from "./routedCore";
import { hear, takeAll } from "./healthLoad";
import { HEALTH_EVENT, type ThreadHealth } from "./sessionHealth.ts";
import { APP_EVENT } from "./appDrive.ts";
import { hearAsk } from "./appAsks.ts";
import type { PortReach } from "./serving";
import type { LinkState, PtyChunk, ServerEvent } from "./types";

/** How soon a machine whose daemon didn't connect is asked again. */
const RETRY_MS = 5_000;

type Hub = {
  peer: Peer;
  socket: HubSocket;
  retry: ReturnType<typeof setTimeout> | null;
  asking: boolean;
  /** Its token was taken by its server since this app started. */
  tokenChecked: boolean;
};
const hubs = new Map<string, Hub>();

function setLink(name: string, patch: Partial<HubLink>) {
  setState((s) => {
    const was = s.hubs[name];
    if (!was) return {};
    return { hubs: { ...s.hubs, [name]: { ...was, ...patch } } };
  });
}

/** Lost: keep the rows, and when it went (the first time, not each retry). */
function lose(name: string, reason: string) {
  const was = getState().hubs[name];
  if (!was) return;
  setLink(name, { state: "unreachable", reason, since: was.state === "unreachable" && was.since ? was.since : Date.now() });
}

function later(hub: Hub) {
  if (hub.retry) clearTimeout(hub.retry);
  hub.retry = setTimeout(() => void connect(hub), RETRY_MS);
}

/** Ask the machine's server to connect to its daemon; the Snapshot follows. */
async function connect(hub: Hub, replace = false) {
  if (hub.retry) clearTimeout(hub.retry);
  hub.retry = null;
  // One ask at a time: the socket opening and a retry can both come due.
  if (hubs.get(hub.peer.name) !== hub || (hub.asking && !replace)) return;
  hub.asking = true;
  try {
    await hub.socket.invoke<number>("connect", replace ? { replace: true } : {});
  } catch (e) {
    const reason = String(e);
    // Its server kept the daemon connection from before: start over on a
    // fresh one, for a fresh Snapshot.
    if (reason === "already connected" && !replace) return void (await connect(hub, true));
    lose(hub.peer.name, reason);
    later(hub);
  } finally {
    hub.asking = false;
  }
}

/** The machine's entry, no longer marked paired. */
function unpaired(url: string) {
  const { prefs } = getState();
  const list = machineList(prefs);
  if (!list.some((p) => p.url === url && p.device)) return;
  const next = list.map((p) => (p.url === url ? { name: p.name, url: p.url } : p));
  void savePrefs({ ...prefs, machineList: next, machines: peersText(next) });
}

/** The subprotocols carrying this Mac's token, when it's paired with the
 *  machine. A token its server no longer takes (it unpaired this Mac) is
 *  forgotten here, and the socket opens without one. */
async function protocolsFor(hub: Hub): Promise<string[] | undefined> {
  const url = hub.peer.url;
  const token = await invoke<string | null>("machine_token", { url }).catch(() => null);
  if (!token) return undefined;
  if (!hub.tokenChecked) {
    const hello = await invoke<{ revoked: boolean }>("machine_hello", { url }).catch(() => null);
    if (hello?.revoked) {
      await invoke("forget_machine", { url, device: null }).catch(() => undefined);
      unpaired(url);
      flash(`${hub.peer.name} unpaired this Mac. Pair it again in Settings › Machines.`);
      return undefined;
    }
    // Not reached: try the token, and ask again next time.
    if (hello) hub.tokenChecked = true;
  }
  return ["observatory", `bearer.${token}`];
}

function open(peer: Peer): Hub {
  const name = peer.name;
  const hub: Hub = { peer, retry: null, asking: false, tokenChecked: false, socket: null as unknown as HubSocket };
  hub.socket = hubSocket(socketUrl(peer.url), {
    name,
    eager: true,
    onOpen: () => void connect(hub),
    protocols: () => protocolsFor(hub),
    // Unpaired while connected: the next try asks about the token first.
    onClose: (code) => {
      if (code === 4401) hub.tokenChecked = false;
    },
  });
  hub.socket.listen("nebula://event", (e) => {
    const event = e.payload as ServerEvent;
    if ("Snapshot" in event) {
      const again = getState().hubs[name]?.loaded;
      setLink(name, { state: "connected", since: null, reason: null, loaded: true });
      handle(event, name);
      // Back after a loss: its server's daemon connection is new, so open
      // panes attach again (as after this Mac's own reconnect).
      if (again) setState((s) => ({ epoch: s.epoch + 1 }));
      // How its threads are, limits and all; an older server doesn't say.
      void hub.socket.invoke<ThreadHealth[]>("threads_health", { agents: null }).then((all) => takeAll(name, all), () => undefined);
      return;
    }
    handle(event, name);
  });
  hub.socket.listen(HEALTH_EVENT, (e) => hear(e.payload as ThreadHealth));
  // The assistant, asking this app to go somewhere (S175).
  hub.socket.listen(APP_EVENT, (e) => hearAsk(name, e.payload));
  hub.socket.listen("nebula://pty", (e) => ptyIn(e.payload as PtyChunk));
  hub.socket.listen("nebula://link", (e) => {
    const link = e.payload as LinkState;
    if (link.state !== "disconnected") return;
    lose(name, link.reason);
    // The socket comes back on its own (and connects then); a daemon that
    // dropped behind a socket still up is asked again here.
    later(hub);
  });
  return hub;
}

/** Open a connection for each machine in the list, and close the ones taken
 *  out of it, with their rows. */
function sync(peers: Peer[]) {
  const wanted = new Map(peers.map((p) => [p.name, p]));
  for (const [name, hub] of hubs) {
    if (wanted.get(name)?.url === hub.peer.url) continue;
    hub.socket.close();
    if (hub.retry) clearTimeout(hub.retry);
    hubs.delete(name);
    takeAll(name, []);
    setState((s) => {
      const rest = { ...s.hubs };
      delete rest[name];
      return { ...placeSnapshot(s, name, { projects: [], worktrees: [], agents: [], terminals: [] }), hubs: rest };
    });
  }
  for (const p of peers) {
    if (hubs.has(p.name)) continue;
    const link: HubLink = { url: p.url, state: "connecting", since: null, reason: null, loaded: false };
    setState((s) => ({ hubs: { ...s.hubs, [p.name]: link } }));
    hubs.set(p.name, open(p));
  }
}

/** Look again now: the socket at once, and the daemon behind it. */
export function retryHub(name: string) {
  if (isPreview()) return void import("./mockRemote").then((m) => m.retryMockHub(name));
  const hub = hubs.get(name);
  if (!hub) return;
  setLink(name, { state: "connecting" });
  hub.socket.retry();
  void connect(hub);
}

let index: { from: unknown[]; index: RouteIndex } | null = null;
/** The machine viaMachine() is sending to, while its `fn` runs. */
let pinned: string | null = null;

function toHub(machine: string, cmd: string, args: unknown): Promise<unknown> {
  const hub = hubs.get(machine);
  if (!hub) return Promise.reject(`${machine} isn't in Settings › Machines any more.`);
  const link = getState().hubs[machine];
  if (link && link.state !== "connected") return Promise.reject(`${machine} is unreachable, so this can't reach it. Retry once it's back.`);
  return hub.socket.invoke(cmd, args as Record<string, unknown>);
}

/** What the store knows now, as routes. */
function routes(): RouteIndex {
  const s = getState();
  const from = [s.machineOf, s.projects, s.worktrees, s.agents];
  if (!index || index.from.some((x, i) => x !== from[i])) index = { from, index: routeIndex(s) };
  return index.index;
}

/** The machine `path` is in a checkout of; null for this Mac, or none. */
export const machineAt = (path: string): string | null => machineOfPath(path, routes());

/** Where each command goes, from what the store knows now. */
function route(cmd: string, args: unknown): Promise<unknown> | null {
  if (pinned) return toHub(pinned, cmd, args);
  const r = routeOf(cmd, args as Record<string, unknown> | undefined, routes());
  if (!r) return null;
  if ("refuse" in r) return Promise.reject(r.refuse);
  return toHub(r.machine, cmd, args);
}

/** Run `fn`, sending the commands it makes before its first wait to
 *  `machine` (null: this Mac, as usual): for asking another machine about
 *  something none of its things name yet, such as a folder to add there. */
function viaMachine<T>(machine: string | null, fn: () => Promise<T>): Promise<T> {
  const was = pinned;
  pinned = machine;
  try {
    return fn();
  } finally {
    pinned = was;
  }
}

/** Add the folder at `path` on `machine` as a project there (nebula's own
 *  AddProject, over that machine's connection). Resolves with its id.
 *  `createMissing` makes the folder and runs git init, when it needs them; `name` unset is the folder's. */
export async function addProjectOn(machine: string | null, path: string, createMissing = false, name: string | null = null): Promise<string> {
  if (isPreview() && machine) return (await import("./mockRemote")).addMockProject(machine, path);
  const created = await viaMachine(machine, () => request("AddProject", { path, name, create_missing: createMissing }));
  if (!created || !("Project" in created)) throw new Error(`${machine ?? "This Mac"} didn't say which project it added.`);
  return created.Project;
}

/** Whether `ports` are up on `machine`, and reachable from here (its
 *  serve's `ports_reach`; runs.ts asks for its threads' dev servers). */
export async function portsReachOn(machine: string, ports: number[]): Promise<PortReach[]> {
  if (isPreview()) return (await import("./mockRemote")).mockPortsReach(ports);
  return viaMachine(machine, () => invoke<PortReach[]>("ports_reach", { ports }));
}

/** An app command run on `machine` (null: here), over its serve. */
export function invokeOn<T>(machine: string | null, cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isPreview() && machine) return import("./mockRemote").then((m) => m.mockInvoke<T>(cmd, args));
  return viaMachine(machine, () => invoke<T>(cmd, args));
}

/** `machine`'s home folder, or null when it can't be asked. */
export async function homeFolderOn(machine: string | null): Promise<string | null> {
  if (isPreview()) return machine ? "/home/dev" : "/Users/dev";
  if (!machine) return import("@tauri-apps/api/path").then((p) => p.homeDir()).catch(() => null);
  return viaMachine(machine, () => invoke<string>("home_dir")).catch(() => null);
}

let started = false;

/** Start following Settings › Machines. Only the Mac app joins machines'
 *  lists: a web page is one machine's own (its chips switch pages). */
export function startHubs() {
  if (started || IS_WEB) return;
  started = true;
  // The browser preview joins made-up threads once its demo list is in.
  if (isPreview()) {
    const once = subscribe(() => {
      const s = getState();
      if (!s.loaded || !machineList(s.prefs).length) return;
      once();
      void import("./mockRemote").then((m) => m.startMockHubs());
    });
    return;
  }
  routeInvokes(route);
  let last = "";
  let seen: unknown = null;
  const follow = () => {
    const { prefs } = getState();
    if (prefs === seen) return;
    seen = prefs;
    const peers = machineList(prefs);
    const key = peers.map((p) => `${p.name}=${p.url}`).join(",");
    if (key === last) return;
    last = key;
    sync(peers);
  };
  subscribe(follow);
  follow();
}
