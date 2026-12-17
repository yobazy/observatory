// A socket to each paired machine (S69's quiet connections, made general in
// S75): each sends `connect` once up and keeps that machine's world from its
// events, says whether it's reached and since when it isn't, and comes back
// with HubSocket's own backoff. `sync` keeps the sockets in step with the
// machine list (a machine removed, or given a new address or token, loses
// its socket); all of them close while the app is in the background and
// come back with it. What else a machine's socket carries (requests and
// their answers, terminals) is wired on by `wire`. Free of React Native, so
// the tests drive it with a fake socket and clock.
import type { LinkState, ServerEvent } from "../nebula/types";
import type { HubSocket, SocketState } from "./socket.ts";
import { EMPTY, reduce, withLink, type World } from "./world.ts";

/** What a machine is to the fleet: where it is and how to get in. */
export interface FleetHost {
  id: string;
  address: string;
  token: string | null;
  sameOrigin?: boolean;
}

/** The part of HubSocket the fleet uses. */
export type FleetSocket = Pick<HubSocket, "start" | "stop" | "on" | "onState" | "invoke" | "retryNow">;

/** What the phone knows of one machine. */
export interface Live {
  world: World;
  socket: SocketState;
  /** Why the socket or its daemon link is down, in the server's words. */
  reason: string;
  /** When the socket last went down, for the offline bar's grace period. */
  downSince: number | null;
}

export const BLANK: Live = { world: EMPTY, socket: "down", reason: "", downSince: null };

/** Its socket is up and its daemon answers. */
export const isOnline = (l: Pick<Live, "world" | "socket"> | undefined) =>
  !!l && l.socket === "up" && l.world.loaded && l.world.link.state === "connected";

export interface FleetOptions<H extends FleetHost> {
  make(host: H): FleetSocket;
  onChange(live: Record<string, Live>): void;
  /** Wire more onto a machine's socket as it's made; returns the unwiring. */
  wire?(host: H, socket: FleetSocket): () => void;
  now?(): number;
  /** How long before its daemon is asked for again (the tests). */
  daemonRetryMs?: number;
}

interface Conn<H> {
  host: H;
  socket: FleetSocket;
  offs: (() => void)[];
  /** Its daemon asked for again while the socket stays up. */
  again: ReturnType<typeof setTimeout> | null;
}

/** nebula restarting under a server that stays up: asked for this often. */
const DAEMON_RETRY_MS = 3_000;

/** Same machine, same way in: anything else needs a new socket. */
const sameWay = (a: FleetHost, b: FleetHost) => a.address === b.address && a.token === b.token && !!a.sameOrigin === !!b.sameOrigin;

export class Fleet<H extends FleetHost> {
  private conns = new Map<string, Conn<H>>();
  private live: Record<string, Live> = {};
  private paused = false;
  private opts: FleetOptions<H>;

  constructor(opts: FleetOptions<H>) {
    this.opts = opts;
  }

  /** Match the machines: a socket for each of `hosts`, none for the rest. */
  sync(hosts: H[]) {
    const want = new Map(hosts.map((h) => [h.id, h]));
    for (const [id, c] of this.conns) {
      const h = want.get(id);
      if (!h || !sameWay(h, c.host)) this.close(id);
      else c.host = h;
    }
    for (const [id, h] of want) if (!this.conns.has(id)) this.open(h);
    const known = Object.fromEntries(Object.entries(this.live).filter(([id]) => want.has(id)));
    if (Object.keys(known).length !== Object.keys(this.live).length) this.set(known);
  }

  /** The app went to the background: close every socket, keep what they knew. */
  pause() {
    if (this.paused) return;
    this.paused = true;
    for (const c of this.conns.values()) c.socket.stop();
  }

  /** Back in front: connect again, at once. */
  resume() {
    if (!this.paused) return;
    this.paused = false;
    for (const c of this.conns.values()) c.socket.start();
  }

  /** Try now, not after the backoff: one machine, or every one. */
  retryNow(id?: string) {
    for (const [cid, c] of this.conns) if (!id || cid === id) c.socket.retryNow();
  }

  /** A machine's socket, while it's paired. */
  socket(id: string): FleetSocket | null {
    return this.conns.get(id)?.socket ?? null;
  }

  invoke<T>(id: string, cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const c = this.conns.get(id);
    if (!c) return Promise.reject(new Error("That machine isn't paired any more."));
    return c.socket.invoke<T>(cmd, args);
  }

  /** A fresh Snapshot from that machine's daemon (pull to refresh), or its
   *  socket now when it's away. */
  async refresh(id: string): Promise<void> {
    const c = this.conns.get(id);
    if (!c) return;
    if (this.live[id]?.socket !== "up") return c.socket.retryNow();
    await this.connectDaemon(id, c.socket, true);
  }

  stopAll() {
    for (const id of [...this.conns.keys()]) this.close(id);
    this.set({});
  }

  private set(live: Record<string, Live>) {
    this.live = live;
    this.opts.onChange(live);
  }

  private update(id: string, fn: (l: Live) => Live) {
    if (!this.conns.has(id)) return;
    const was = this.live[id] ?? BLANK;
    const next = fn(was);
    if (next.world !== was.world || next.socket !== was.socket || next.reason !== was.reason || next.downSince !== was.downSince)
      this.set({ ...this.live, [id]: next });
  }

  private open(host: H) {
    const s = this.opts.make(host);
    const id = host.id;
    const conn: Conn<H> = { host, socket: s, offs: [], again: null };
    this.conns.set(id, conn);
    const now = () => (this.opts.now ?? Date.now)();
    conn.offs = [
      s.on("nebula://event", (p) =>
        this.update(id, (l) => {
          const event = p as ServerEvent;
          const world = reduce(l.world, event);
          if (world === l.world) return l;
          // A Snapshot means the daemon is there.
          const fresh = "Snapshot" in event && world.link.state !== "connected";
          return { ...l, world: fresh ? { ...world, link: { state: "connected", daemonPid: 0 } } : world };
        }),
      ),
      s.on("nebula://link", (p) => {
        const link = p as LinkState;
        this.update(id, (l) => ({ ...l, world: withLink(l.world, link), reason: link.state === "disconnected" ? link.reason : l.reason }));
        if (link.state === "disconnected") this.daemonSoon(id, s);
      }),
      s.onState((st, reason) => {
        this.update(id, (l) => ({
          socket: st,
          reason: st === "up" ? "" : (reason ?? l.reason),
          downSince: st === "up" ? null : (l.downSince ?? now()),
          // Down: what it last knew stays, marked as not vouched for (the
          // daemon link went with the socket).
          world: st === "down" || st === "revoked" ? withLink(l.world, { state: "disconnected", reason: reason ?? "Lost the connection." }) : l.world,
        }));
        if (st === "up") void this.connectDaemon(id, s, false);
      }),
      ...(this.opts.wire ? [this.opts.wire(host, s)] : []),
    ];
    if (!this.paused) s.start();
  }

  /** The socket is up but its daemon isn't: ask again in a moment, until it
   *  answers or the socket goes (its own return asks then). */
  private daemonSoon(id: string, s: FleetSocket) {
    const c = this.conns.get(id);
    if (!c || c.socket !== s || c.again || this.live[id]?.socket !== "up") return;
    c.again = setTimeout(() => {
      c.again = null;
      const l = this.live[id];
      if (this.conns.get(id) !== c || l?.socket !== "up" || l.world.link.state === "connected") return;
      void this.connectDaemon(id, s, false);
    }, this.opts.daemonRetryMs ?? DAEMON_RETRY_MS);
  }

  /** Open (or, `replace`, reopen for a fresh Snapshot) the socket's daemon
   *  connection. */
  private async connectDaemon(id: string, s: FleetSocket, replace: boolean): Promise<void> {
    try {
      await s.invoke("connect", replace ? { replace: true } : {});
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      if (!replace && reason === "already connected") return this.connectDaemon(id, s, true);
      if (this.conns.get(id)?.socket !== s || this.live[id]?.socket !== "up") return;
      this.update(id, (l) => ({ ...l, world: withLink(l.world, { state: "disconnected", reason }), reason }));
      this.daemonSoon(id, s);
    }
  }

  private close(id: string) {
    const c = this.conns.get(id);
    if (!c) return;
    this.conns.delete(id);
    if (c.again) clearTimeout(c.again);
    c.offs.forEach((f) => f());
    c.socket.stop();
  }
}
