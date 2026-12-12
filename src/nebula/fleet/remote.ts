// The other machines the desktop is paired with (S76): a socket to each
// one's `observatory serve`, which sends `connect` and keeps that machine's
// world from its events (the shared Fleet, the phone's own), and nothing
// else: no terminal is attached and nothing on them is acted on from here.
//
// Before a socket opens, the machine's `/hello` is asked (with its token):
// a 401 means it removed this Mac; a server that doesn't say its
// `socketProtocol` is too old for a webview's socket; one that doesn't answer
// is asked again later. The webview can't put the token in a header, so it
// goes as a subprotocol, `observatory, bearer.<token>` (serve/auth.rs).
//
// Free of Tauri and React: the app wires `hello`, `token` and the WebSocket
// in (useFleet.ts); the tests use fakes and a clock.
import { Fleet, BLANK, isOnline, type FleetHost, type FleetSocket, type Live } from "../../hub/fleet.ts";
import { HubSocket, type Timers, type WsLike } from "../../hub/socket.ts";

/** A paired machine as the prefs keep it (`pairedMachines`); its token is in
 *  the Keychain, by address. */
export interface PairedMachine {
  /** Stable here, made when it's paired. */
  id: string;
  /** What it calls itself (its /hello), or what it was renamed to. */
  name: string;
  /** `https://host:port`, as S47's machines are written. */
  url: string;
  /** This Mac's id in that machine's paired devices, for Remove. */
  device?: string;
}

/** Where a machine is: asking its /hello, too old, removed this Mac, no
 *  token here, not answering, or its socket's state. */
export type RemoteStatus = "hello" | "old" | "revoked" | "unpaired" | "unreached" | "connecting" | "up" | "down";

export interface RemoteMachine {
  machine: PairedMachine;
  status: RemoteStatus;
  /** What to say about it when it isn't up. */
  reason: string;
  /** The name its /hello gave, to tell two entries for one machine apart. */
  helloName: string | null;
  live: Live;
  /** Its socket is up and its daemon answers. */
  online: boolean;
}

export interface HelloAnswer {
  revoked: boolean;
  hello: { name?: string; socketProtocol?: string } | null;
}

export interface RemoteDeps {
  hello(url: string): Promise<HelloAnswer>;
  token(url: string): Promise<string | null>;
  socket(url: string, token: string): FleetSocket;
  onChange(machines: RemoteMachine[]): void;
  timers?: Timers;
  now?(): number;
}

/** How long before a machine that didn't answer its /hello is asked again. */
export const HELLO_RETRY_MS = 30_000;

export const revokedReason = (name: string) => `${name} removed this Mac · Pair again`;
export const oldReason = (name: string) => `Update Observatory on ${name} to see its threads here`;

/** The address of a machine's socket: wss for https, ws for a plain http
 *  one (the sandbox's). */
export const socketUrlOf = (url: string) => `${url.replace(/^http/, "ws")}/ws`;

/** What a webview's WebSocket offers as its subprotocols, carrying the token. */
export const socketProtocols = (token: string) => ["observatory", `bearer.${token}`];

/** A machine's socket: HubSocket over a WebSocket that sends the token as a
 *  subprotocol (`open` is `new WebSocket(url, protocols)` in the app). */
export function remoteSocket(url: string, token: string, open: (url: string, protocols: string[]) => WsLike, timers?: Timers): HubSocket {
  return new HubSocket(socketUrlOf(url), {}, (u) => open(u, socketProtocols(token)), timers);
}

interface Entry {
  machine: PairedMachine;
  status: RemoteStatus;
  reason: string;
  helloName: string | null;
  token: string | null;
  retry: unknown;
  /** Bumped when it's asked again or removed, so a late answer is dropped. */
  gen: number;
}

/** Same machine, same address: anything else is asked afresh. */
const same = (a: PairedMachine, b: PairedMachine) => a.url === b.url;

export class RemoteFleet {
  private entries = new Map<string, Entry>();
  private order: string[] = [];
  private live: Record<string, Live> = {};
  private fleet: Fleet<FleetHost>;
  private deps: RemoteDeps;
  private timers: Timers;

  constructor(deps: RemoteDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as number) };
    this.fleet = new Fleet<FleetHost>({
      make: (h) => deps.socket(h.address, h.token ?? ""),
      onChange: (live) => {
        this.live = live;
        this.emit();
      },
      now: deps.now,
    });
  }

  /** Match the paired machines: ask each new one's /hello, drop the gone. */
  sync(machines: PairedMachine[]) {
    const want = new Map(machines.map((m) => [m.id, m]));
    for (const [id, e] of this.entries) {
      const m = want.get(id);
      if (!m || !same(m, e.machine)) this.drop(id);
      else e.machine = m;
    }
    this.order = machines.map((m) => m.id);
    for (const m of machines) if (!this.entries.has(m.id)) this.add(m);
    this.connect();
    this.emit();
  }

  /** Ask again now: one machine from the start (after pairing it again), or
   *  every one not up, a dropped socket by trying it at once. */
  recheck(id?: string) {
    for (const [eid, e] of this.entries) {
      if (id && eid !== id) continue;
      const { status } = this.view(e);
      if (!id && status === "up") continue;
      if (!id && (status === "down" || status === "connecting")) this.fleet.retryNow(eid);
      else void this.ask(eid);
    }
  }

  invoke<T>(id: string, cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.fleet.invoke<T>(id, cmd, args);
  }

  stop() {
    for (const id of [...this.entries.keys()]) this.drop(id);
    this.fleet.stopAll();
  }

  snapshot(): RemoteMachine[] {
    return this.order
      .map((id) => this.entries.get(id))
      .filter((e): e is Entry => !!e)
      .map((e) => this.view(e));
  }

  private view(e: Entry): RemoteMachine {
    const live = this.live[e.machine.id] ?? BLANK;
    if (e.status !== "connecting") return { machine: e.machine, status: e.status, reason: e.reason, helloName: e.helloName, live, online: false };
    const s = live.socket;
    const status: RemoteStatus = s === "revoked" ? "revoked" : s === "up" ? "up" : s === "down" ? "down" : "connecting";
    const reason =
      status === "revoked" ? revokedReason(e.machine.name) : status === "down" ? live.reason || `Can't reach ${e.machine.name}` : status === "up" && !isOnline(live) ? live.reason : "";
    return { machine: e.machine, status, reason, helloName: e.helloName, live, online: isOnline(live) };
  }

  private emit() {
    this.deps.onChange(this.snapshot());
  }

  private add(m: PairedMachine) {
    this.entries.set(m.id, { machine: m, status: "hello", reason: "", helloName: null, token: null, retry: null, gen: 0 });
    void this.ask(m.id);
  }

  private drop(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    if (e.retry) this.timers.clearTimeout(e.retry);
    e.gen++;
    this.entries.delete(id);
  }

  private set(id: string, gen: number, change: Partial<Entry>) {
    const e = this.entries.get(id);
    if (!e || e.gen !== gen) return false;
    Object.assign(e, change);
    return true;
  }

  /** Ask its /hello, then its token: what decides whether a socket opens. */
  private async ask(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    if (e.retry) this.timers.clearTimeout(e.retry);
    const gen = ++e.gen;
    const { url, name } = e.machine;
    // Off the fleet while it's asked again, so a revoked socket goes.
    this.set(id, gen, { status: "hello", token: null, retry: null });
    this.connect();
    this.emit();
    let next: Partial<Entry>;
    try {
      const said = await this.deps.hello(url);
      const helloName = said.hello?.name ?? null;
      if (said.revoked) next = { status: "revoked", reason: revokedReason(name) };
      else if (said.hello?.socketProtocol !== "observatory") next = { status: "old", reason: oldReason(name), helloName };
      else {
        const token = await this.deps.token(url);
        next = token ? { status: "connecting", reason: "", helloName, token } : { status: "unpaired", reason: `Not paired with ${name} · Pair`, helloName };
      }
    } catch (err) {
      next = { status: "unreached", reason: err instanceof Error ? err.message : String(err) };
      const retry = this.timers.setTimeout(() => void this.ask(id), HELLO_RETRY_MS);
      if (!this.set(id, gen, { retry })) this.timers.clearTimeout(retry);
    }
    if (!this.set(id, gen, next)) return;
    this.connect();
    this.emit();
  }

  /** The fleet's sockets: the machines whose /hello let them in. */
  private connect() {
    const hosts: FleetHost[] = [];
    for (const id of this.order) {
      const e = this.entries.get(id);
      if (e?.status === "connecting" && e.token) hosts.push({ id, address: e.machine.url, token: e.token });
    }
    this.fleet.sync(hosts);
  }
}

/** Entries that report the same /hello name: one machine paired twice. */
export function pairedTwice(machines: Pick<RemoteMachine, "machine" | "helloName">[]): Set<string> {
  const byName = new Map<string, string[]>();
  for (const m of machines) {
    if (!m.helloName) continue;
    const k = m.helloName.toLowerCase();
    byName.set(k, [...(byName.get(k) ?? []), m.machine.id]);
  }
  return new Set([...byName.values()].filter((ids) => ids.length > 1).flat());
}
