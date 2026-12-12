// The quiet connections (S69): one socket to each paired machine other than
// the current one, so the phone knows every machine's projects without
// switching. Each sends `connect` and keeps the world from its events
// (projects, checkouts, threads); it never attaches a terminal, reads a
// transcript or polls. It comes back with HubSocket's own backoff, closes
// when its machine is removed or becomes the current one (the main socket
// has it then), and all of them close while the app is in the background.
// Free of React Native, so the tests drive it with a fake socket and clock.
import type { LinkState, ServerEvent } from "@shared/nebula/types";
import type { Host } from "@/api/hosts";
import type { HubSocket, SocketState } from "@/api/socket";
import { EMPTY, reduce, withLink, type World } from "./reducer";

/** What the phone knows of a machine it isn't on. */
export interface Remote {
  world: World;
  socket: SocketState;
}

/** The part of HubSocket this uses. */
export type QuietSocket = Pick<HubSocket, "start" | "stop" | "on" | "onState" | "invoke">;

interface Conn {
  host: Host;
  socket: QuietSocket;
  offs: (() => void)[];
}

/** Same machine, same way in: anything else needs a new socket. */
const sameWay = (a: Host, b: Host) => a.address === b.address && a.token === b.token && !!a.sameOrigin === !!b.sameOrigin;

export const remoteOnline = (r: Remote | undefined) => !!r && r.socket === "up" && r.world.loaded && r.world.link.state === "connected";

export class Quiet {
  private conns = new Map<string, Conn>();
  private remotes: Record<string, Remote> = {};
  private paused = false;

  constructor(
    private make: (host: Host) => QuietSocket,
    private onChange: (remotes: Record<string, Remote>) => void,
  ) {}

  /** Match the machines: a socket for each but `currentId`, none for the rest. */
  sync(hosts: Host[], currentId: string | null) {
    const want = new Map(hosts.filter((h) => h.id !== currentId).map((h) => [h.id, h]));
    for (const [id, c] of this.conns) {
      const h = want.get(id);
      if (!h || !sameWay(h, c.host)) this.close(id);
      else c.host = h;
    }
    for (const [id, h] of want) if (!this.conns.has(id)) this.open(h);
    const known = Object.fromEntries(Object.entries(this.remotes).filter(([id]) => want.has(id)));
    if (Object.keys(known).length !== Object.keys(this.remotes).length) this.set(known);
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

  /** Ask one of the other machines (its project's origin). */
  invoke<T>(hostId: string, cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const c = this.conns.get(hostId);
    if (!c) return Promise.reject(new Error("Not connected to that machine."));
    return c.socket.invoke<T>(cmd, args);
  }

  stopAll() {
    for (const id of [...this.conns.keys()]) this.close(id);
    this.set({});
  }

  private set(remotes: Record<string, Remote>) {
    this.remotes = remotes;
    this.onChange(remotes);
  }

  private update(id: string, fn: (r: Remote) => Remote) {
    if (!this.conns.has(id)) return;
    const was = this.remotes[id] ?? { world: EMPTY, socket: "down" };
    const next = fn(was);
    if (next.world !== was.world || next.socket !== was.socket) this.set({ ...this.remotes, [id]: next });
  }

  private open(host: Host) {
    const s = this.make(host);
    const id = host.id;
    const conn: Conn = { host, socket: s, offs: [] };
    this.conns.set(id, conn);
    conn.offs = [
      s.on("nebula://event", (p) =>
        this.update(id, (r) => {
          const event = p as ServerEvent;
          const world = reduce(r.world, event);
          if (world === r.world) return r;
          // A Snapshot means the daemon is there.
          const fresh = "Snapshot" in event && world.link.state !== "connected";
          return { ...r, world: fresh ? { ...world, link: { state: "connected", daemonPid: 0 } } : world };
        }),
      ),
      s.on("nebula://link", (p) => this.update(id, (r) => ({ ...r, world: withLink(r.world, p as LinkState) }))),
      s.onState((st, reason) => {
        this.update(id, (r) => ({
          socket: st,
          // Down: what it last knew stays, marked as not vouched for.
          world: st === "down" || st === "revoked" ? withLink(r.world, { state: "disconnected", reason: reason ?? "Lost the connection." }) : r.world,
        }));
        if (st === "up") void this.connectDaemon(s, false);
      }),
    ];
    if (!this.paused) s.start();
  }

  private async connectDaemon(s: QuietSocket, replace: boolean): Promise<void> {
    try {
      await s.invoke("connect", replace ? { replace: true } : {});
    } catch (e) {
      if (!replace && e instanceof Error && e.message === "already connected") return this.connectDaemon(s, true);
    }
  }

  private close(id: string) {
    const c = this.conns.get(id);
    if (!c) return;
    this.conns.delete(id);
    c.offs.forEach((f) => f());
    c.socket.stop();
  }
}
