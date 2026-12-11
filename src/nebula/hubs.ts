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
import { hubSocket, socketUrl, type HubSocket } from "../web/socket";
import { IS_WEB } from "../web/platform";
import { getState, setState, subscribe } from "./store";
import { handle, isPreview, ptyIn } from "./client";
import { machineList, type Peer } from "./machines";
import { placeSnapshot, type HubLink } from "./remote";
import { routeIndex, routeOf, type RouteIndex } from "./remoteRoute";
import { routeInvokes } from "./routedCore";
import type { LinkState, PtyChunk, ServerEvent } from "./types";

/** How soon a machine whose daemon didn't connect is asked again. */
const RETRY_MS = 5_000;

type Hub = { peer: Peer; socket: HubSocket; retry: ReturnType<typeof setTimeout> | null; asking: boolean };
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

function open(peer: Peer): Hub {
  const name = peer.name;
  const hub: Hub = { peer, retry: null, asking: false, socket: null as unknown as HubSocket };
  hub.socket = hubSocket(socketUrl(peer.url), { name, eager: true, onOpen: () => void connect(hub) });
  hub.socket.listen("nebula://event", (e) => {
    const event = e.payload as ServerEvent;
    if ("Snapshot" in event) {
      const again = getState().hubs[name]?.loaded;
      setLink(name, { state: "connected", since: null, reason: null, loaded: true });
      handle(event, name);
      // Back after a loss: its server's daemon connection is new, so open
      // panes attach again (as after this Mac's own reconnect).
      if (again) setState((s) => ({ epoch: s.epoch + 1 }));
      return;
    }
    handle(event, name);
  });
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
  hub.socket.wake();
  void connect(hub);
}

let index: { from: unknown[]; index: RouteIndex } | null = null;

/** Where each command goes, from what the store knows now. */
function route(cmd: string, args: unknown): Promise<unknown> | null {
  const s = getState();
  const from = [s.machineOf, s.projects, s.worktrees, s.agents];
  if (!index || index.from.some((x, i) => x !== from[i])) index = { from, index: routeIndex(s) };
  const r = routeOf(cmd, args as Record<string, unknown> | undefined, index.index);
  if (!r) return null;
  if ("refuse" in r) return Promise.reject(r.refuse);
  const hub = hubs.get(r.machine);
  if (!hub) return Promise.reject(`${r.machine} isn't in Settings › Machines any more.`);
  const link = s.hubs[r.machine];
  if (link && link.state !== "connected") return Promise.reject(`${r.machine} is unreachable, so this can't reach it. Retry once it's back.`);
  return hub.socket.invoke(cmd, args as Record<string, unknown>);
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
