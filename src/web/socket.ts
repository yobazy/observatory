// The web build's one connection to `observatory serve` (src-tauri/src/serve):
// `invoke` and `listen` for the shims in this folder, over a WebSocket.
// Requests go as {id, cmd, args} and come back as {id, ok} or {id, err};
// events arrive as {event, payload}.
//
// When the socket drops (a phone locks, the network changes, the hub
// restarts) every request in flight fails, the app hears `nebula://link` go
// disconnected, and the socket comes back on its own: sooner when the page is
// looked at again. The app's own retry then connects to the daemon afresh and
// gets a new Snapshot.

type Handler = (event: { event: string; id: number; payload: unknown }) => void;

const listeners = new Map<string, Set<Handler>>();
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
/** Requests made while the socket opens, sent once it has. */
let queued: string[] = [];
let ws: WebSocket | null = null;
let nextId = 1;
let backoff = 500;
let reconnect: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;

const PING_EVERY_MS = 20_000;
/** A ping unanswered this long means the socket is dead without saying so. */
const PING_DEADLINE_MS = 8_000;
const MAX_BACKOFF_MS = 10_000;

/** Whether the socket to the hub is open, said on this page's own event:
 *  `nebula://link` is about the daemon behind the hub, and comes over it. */
export const SOCKET_EVENT = "web://socket";
/** Null until the first try has opened or failed. */
let up: boolean | null = null;
export const socketUp = () => up;
function setUp(now: boolean) {
  if (up === now) return;
  up = now;
  dispatch(SOCKET_EVENT, { up });
}

function url(): string {
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}

/** Hand an event to this page's listeners, as Tauri's `emit` would. */
export function dispatch(event: string, payload: unknown) {
  listeners.get(event)?.forEach((h) => {
    try {
      h({ event, id: 0, payload });
    } catch (e) {
      console.error(`[web] ${event} listener`, e);
    }
  });
}

export function listen(event: string, handler: Handler): () => void {
  let set = listeners.get(event);
  if (!set) listeners.set(event, (set = new Set()));
  set.add(handler);
  return () => set.delete(handler);
}

function connect() {
  if (reconnect) clearTimeout(reconnect);
  reconnect = null;
  const socket = new WebSocket(url());
  ws = socket;
  socket.onopen = () => {
    if (ws !== socket) return;
    backoff = 500;
    setUp(true);
    const out = queued;
    queued = [];
    out.forEach((m) => socket.send(m));
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => ping(socket), PING_EVERY_MS);
  };
  socket.onmessage = (m) => {
    let msg: { id?: number; ok?: unknown; err?: unknown; event?: string; payload?: unknown };
    try {
      msg = JSON.parse(String(m.data));
    } catch {
      return;
    }
    if (typeof msg.event === "string") return dispatch(msg.event, msg.payload);
    const p = msg.id != null ? pending.get(msg.id) : undefined;
    if (!p) return;
    pending.delete(msg.id!);
    if ("err" in msg) p.reject(msg.err);
    else p.resolve(msg.ok);
  };
  socket.onclose = () => lost(socket, "Lost the connection to Observatory on the hub.");
  socket.onerror = () => {};
}

/** The socket is gone: fail what was waiting, say so, and come back. */
function lost(socket: WebSocket, reason: string) {
  if (ws !== socket) return;
  ws = null;
  socket.onopen = socket.onmessage = socket.onclose = null;
  try {
    socket.close();
  } catch {
    // Already closed.
  }
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
  for (const p of pending.values()) p.reject(reason);
  pending.clear();
  queued = [];
  setUp(false);
  dispatch("nebula://link", { state: "disconnected", reason });
  reconnect = setTimeout(connect, backoff);
  backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
}

function ping(socket: WebSocket) {
  const dead = setTimeout(() => lost(socket, "The hub stopped answering."), PING_DEADLINE_MS);
  void invoke("ping").then(
    () => clearTimeout(dead),
    () => clearTimeout(dead),
  );
}

/** Back at once, not after the backoff, when the page is looked at again or
 *  the network returns: a phone drops the socket while it's locked. */
function wake() {
  if (!ws && reconnect) connect();
}

/** Try the hub now, not after the backoff (the offline bar's tap). */
export function retryNow() {
  backoff = 500;
  wake();
}

let started = false;

export function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!started) {
    started = true;
    connect();
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && wake());
    window.addEventListener("online", wake);
    window.addEventListener("pageshow", wake);
  }
  const socket = ws;
  if (!socket) return Promise.reject("Not connected to Observatory on the hub.");
  const id = nextId++;
  const msg = JSON.stringify({ id, cmd, args });
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    if (socket.readyState === WebSocket.OPEN) socket.send(msg);
    else queued.push(msg);
  });
}
