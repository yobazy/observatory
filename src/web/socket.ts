// A connection to `observatory serve` (src-tauri/src/serve): `invoke` and
// `listen` over one WebSocket. The web build has one, to the server that
// served its page, for the shims in this folder; the Mac app has one for each
// other machine in Settings › Machines (src/nebula/hubs.ts), so their threads
// join its list (S44). Requests go as {id, cmd, args} and come back as
// {id, ok} or {id, err}; events arrive as {event, payload}.
//
// When the socket drops (a phone locks, the network changes, the hub
// restarts) every request in flight fails, the listeners hear `nebula://link`
// go disconnected, and the socket comes back on its own: sooner when the page
// is looked at again. The app's own retry then connects to the daemon afresh
// and gets a new Snapshot.

type Handler = (event: { event: string; id: number; payload: unknown }) => void;

export interface HubSocket {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  listen(event: string, handler: Handler): () => void;
  /** Hand an event to this socket's listeners, as Tauri's `emit` would. */
  dispatch(event: string, payload: unknown): void;
  /** Open it now, if it's waiting to come back. */
  wake(): void;
  /** Close it for good. */
  close(): void;
}

export interface SocketOptions {
  /** What the link's reasons call the other end: "the hub", "pc". */
  name: string;
  /** Open at once, not on the first request. */
  eager?: boolean;
  /** Called each time the socket opens (again). */
  onOpen?: () => void;
}

const PING_EVERY_MS = 20_000;
/** A ping unanswered this long means the socket is dead without saying so. */
const PING_DEADLINE_MS = 8_000;
const MAX_BACKOFF_MS = 10_000;

export function hubSocket(url: string, opts: SocketOptions): HubSocket {
  const listeners = new Map<string, Set<Handler>>();
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  /** Requests made while the socket opens, sent once it has. */
  let queued: string[] = [];
  let ws: WebSocket | null = null;
  let nextId = 1;
  let backoff = 500;
  let reconnect: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let started = false;
  let closed = false;

  function dispatch(event: string, payload: unknown) {
    listeners.get(event)?.forEach((h) => {
      try {
        h({ event, id: 0, payload });
      } catch (e) {
        console.error(`[socket] ${event} listener`, e);
      }
    });
  }

  function connect() {
    if (reconnect) clearTimeout(reconnect);
    reconnect = null;
    if (closed) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (e) {
      ws = null;
      return void again(`Couldn't reach ${opts.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
    ws = socket;
    socket.onopen = () => {
      if (ws !== socket) return;
      backoff = 500;
      const out = queued;
      queued = [];
      out.forEach((m) => socket.send(m));
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => ping(socket), PING_EVERY_MS);
      opts.onOpen?.();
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
    socket.onclose = () => lost(socket, `Lost the connection to Observatory on ${opts.name}.`);
    // Browsers follow a failed connect's error with a close; Node's
    // WebSocket may not, so the error counts as the loss too.
    socket.onerror = () => lost(socket, `Lost the connection to Observatory on ${opts.name}.`);
  }

  /** The socket is gone: fail what was waiting, say so, and come back. */
  function lost(socket: WebSocket, reason: string) {
    if (ws !== socket) return;
    ws = null;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
    again(reason);
  }

  function again(reason: string) {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
    for (const p of pending.values()) p.reject(reason);
    pending.clear();
    queued = [];
    dispatch("nebula://link", { state: "disconnected", reason });
    if (closed) return;
    reconnect = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
  }

  function ping(socket: WebSocket) {
    const dead = setTimeout(() => lost(socket, `${opts.name[0].toUpperCase()}${opts.name.slice(1)} stopped answering.`), PING_DEADLINE_MS);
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
  const onVisible = () => document.visibilityState === "visible" && wake();

  function start() {
    if (started) return;
    started = true;
    connect();
    if (typeof document === "undefined") return;
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", wake);
    window.addEventListener("pageshow", wake);
  }

  function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    start();
    const socket = ws;
    if (!socket) return Promise.reject(`Not connected to Observatory on ${opts.name}.`);
    const id = nextId++;
    const msg = JSON.stringify({ id, cmd, args });
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      if (socket.readyState === WebSocket.OPEN) socket.send(msg);
      else queued.push(msg);
    });
  }

  function listen(event: string, handler: Handler): () => void {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  }

  function close() {
    closed = true;
    if (reconnect) clearTimeout(reconnect);
    if (pingTimer) clearInterval(pingTimer);
    const socket = ws;
    ws = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
    for (const p of pending.values()) p.reject(`Stopped talking to ${opts.name}.`);
    pending.clear();
    if (typeof document === "undefined") return;
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", wake);
    window.removeEventListener("pageshow", wake);
  }

  if (opts.eager) start();
  return { invoke, listen, dispatch, wake, close };
}

/** The `/ws` address of a machine's page address (`https://host:port`). */
export function socketUrl(page: string): string {
  return `${page.replace(/^http/, "ws").replace(/\/+$/, "")}/ws`;
}

// The web build's own connection, to the server that served the page. Made
// on first use, so the Mac app (which never calls these) never opens it.
let own: HubSocket | null = null;
const page = () =>
  (own ??= hubSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`, { name: "the hub" }));

export function dispatch(event: string, payload: unknown) {
  page().dispatch(event, payload);
}

export function listen(event: string, handler: Handler): () => void {
  return page().listen(event, handler);
}

export function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return page().invoke<T>(cmd, args);
}
