// A connection to `observatory serve`: requests go as
// {id, cmd, args} and come back as {id, ok} or {id, err}; events arrive as
// {event, payload}. The same protocol as the web build's src/web/socket.ts.
//
// When the socket drops (the phone locks, the network changes, the hub
// restarts) every request in flight fails, listeners hear the state go down,
// and it comes back on its own with a backoff, at once when `retryNow` is
// called (the app coming to the front, a tap on the offline bar). Free of
// React Native, so the root tests drive it with a fake WebSocket and clock;
// the phone app imports it (mobile/src/api/socket.ts).

export type SocketState = "connecting" | "up" | "down" | "revoked";

/** The close code the server ends a socket with when this phone's pairing
 *  was revoked (`observatory pair --revoke`, or Remove on the Mac). */
export const REVOKED_CLOSE = 4401;
export const REVOKED_REASON = "This phone was removed from that machine. Pair again.";

/** The part of WebSocket this uses. */
export interface WsLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export type WsFactory = (url: string, headers: Record<string, string>) => WsLike;

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

export const PING_EVERY_MS = 20_000;
/** A ping unanswered this long means the socket is dead without saying so. */
export const PING_DEADLINE_MS = 8_000;
export const FIRST_BACKOFF_MS = 500;
export const MAX_BACKOFF_MS = 10_000;
const OPEN = 1;

type Handler = (payload: unknown) => void;

/** Sent, and the connection went before an answer: it may have been done. */
export class NoAnswer extends Error {}

export class HubSocket {
  private ws: WsLike | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private queued: string[] = [];
  private listeners = new Map<string, Set<Handler>>();
  private stateListeners = new Set<(s: SocketState, reason?: string) => void>();
  private backoff = FIRST_BACKOFF_MS;
  private reconnect: unknown = null;
  private pingTimer: unknown = null;
  /** Messages in so far: any of them says the socket is alive. */
  private heard = 0;
  private stopped = true;
  state: SocketState = "down";
  /** Why it last went down, for the offline bar. */
  reason = "";

  private url: string;
  private headers: Record<string, string>;
  private open: WsFactory;
  private timers: Timers;

  constructor(url: string, headers: Record<string, string>, open: WsFactory, timers?: Timers) {
    this.url = url;
    this.headers = headers;
    this.open = open;
    this.timers = timers ?? { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as number) };
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  /** Close for good: switching machines, or removing this one. */
  stop() {
    this.stopped = true;
    if (this.reconnect) this.timers.clearTimeout(this.reconnect);
    this.reconnect = null;
    if (this.ws) this.lost(this.ws, "Closed.");
  }

  on(event: string, handler: Handler): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  }

  onState(fn: (s: SocketState, reason?: string) => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  /** Try now, not after the backoff. */
  retryNow() {
    if (this.stopped) return;
    this.backoff = FIRST_BACKOFF_MS;
    if (!this.ws) this.connect();
  }

  invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const socket = this.ws;
    if (!socket) return Promise.reject(new Error(this.reason || "Not connected."));
    const id = this.nextId++;
    const msg = JSON.stringify({ id, cmd, args });
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      if (socket.readyState === OPEN) socket.send(msg);
      else this.queued.push(msg);
    });
  }

  private setState(s: SocketState, reason?: string) {
    if (this.state === s) return;
    this.state = s;
    this.stateListeners.forEach((fn) => fn(s, reason));
  }

  private emit(event: string, payload: unknown) {
    this.listeners.get(event)?.forEach((h) => {
      try {
        h(payload);
      } catch (e) {
        console.error(`[socket] ${event} listener`, e);
      }
    });
  }

  private connect() {
    if (this.reconnect) this.timers.clearTimeout(this.reconnect);
    this.reconnect = null;
    this.setState("connecting");
    let socket: WsLike;
    try {
      socket = this.open(this.url, this.headers);
    } catch (e) {
      this.reason = String(e);
      this.setState("down", this.reason);
      this.schedule();
      return;
    }
    this.ws = socket;
    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.backoff = FIRST_BACKOFF_MS;
      this.reason = "";
      const out = this.queued;
      this.queued = [];
      out.forEach((m) => socket.send(m));
      this.schedulePing(socket);
      this.setState("up");
    };
    socket.onmessage = (m) => this.receive(String(m.data));
    socket.onclose = (ev) => {
      if (ev?.code === REVOKED_CLOSE) {
        // Trying again would only be refused: stop, and say pair again.
        this.stopped = true;
        this.lost(socket, REVOKED_REASON);
        this.setState("revoked", REVOKED_REASON);
      } else this.lost(socket, "Lost the connection.");
    };
    socket.onerror = () => {};
  }

  private receive(text: string) {
    this.heard++;
    let msg: { id?: number; ok?: unknown; err?: unknown; event?: string; payload?: unknown };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof msg.event === "string") return this.emit(msg.event, msg.payload);
    const p = msg.id != null ? this.pending.get(msg.id) : undefined;
    if (!p) return;
    this.pending.delete(msg.id!);
    if ("err" in msg) p.reject(new Error(typeof msg.err === "string" ? msg.err : JSON.stringify(msg.err)));
    else p.resolve(msg.ok);
  }

  /** The socket is gone: fail what was waiting, say so, and come back. */
  private lost(socket: WsLike, reason: string) {
    if (this.ws !== socket) return;
    this.ws = null;
    socket.onopen = socket.onmessage = socket.onclose = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
    if (this.pingTimer) this.timers.clearTimeout(this.pingTimer);
    this.pingTimer = null;
    for (const p of this.pending.values()) p.reject(new NoAnswer(reason));
    this.pending.clear();
    this.queued = [];
    this.reason = reason;
    this.setState("down", reason);
    if (!this.stopped) this.schedule();
  }

  private schedule() {
    this.reconnect = this.timers.setTimeout(() => this.connect(), this.backoff);
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
  }

  private schedulePing(socket: WsLike) {
    this.pingTimer = this.timers.setTimeout(() => {
      if (this.ws !== socket) return;
      // Dead when nothing at all comes in for the deadline: a pong queued
      // behind big answers on a slow link is late, not lost.
      let dead: unknown = null;
      const watch = (heard: number) => {
        dead = this.timers.setTimeout(() => {
          if (this.ws !== socket) return;
          if (this.heard !== heard) watch(this.heard);
          else this.lost(socket, "The machine stopped answering.");
        }, PING_DEADLINE_MS);
      };
      watch(this.heard);
      const done = () => {
        this.timers.clearTimeout(dead);
        if (this.ws === socket) this.schedulePing(socket);
      };
      this.invoke("ping").then(done, () => this.timers.clearTimeout(dead));
    }, PING_EVERY_MS);
  }
}
