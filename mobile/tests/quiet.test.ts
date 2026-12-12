import { describe, expect, it } from "vitest";
import { HubSocket, FIRST_BACKOFF_MS } from "@/api/socket";
import type { Host } from "@/api/hosts";
import { Quiet, remoteOnline, type Remote } from "@/nebula/quiet";
import { FakeWs, clock } from "./fakeSocket";
import { project } from "./fixtures";

const host = (id: string, over: Partial<Host> = {}): Host => ({ id, name: id, address: `${id}.ts.net:7443`, token: `t-${id}`, deviceId: null, pairedAt: 0, ...over });

function setup() {
  const made: FakeWs[] = [];
  const c = clock();
  let remotes: Record<string, Remote> = {};
  const q = new Quiet(
    (h) =>
      new HubSocket(`wss://${h.address}/ws`, { Authorization: `Bearer ${h.token}` }, (u, hd) => {
        const ws = new FakeWs(u, hd);
        made.push(ws);
        return ws;
      }, c),
    (r) => (remotes = r),
  );
  return { q, made, c, remotes: () => remotes };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const sent = (ws: FakeWs) => ws.sent.map((m) => JSON.parse(m) as { id: number; cmd: string; args: unknown });
const snapshot = (...projects: ReturnType<typeof project>[]) => ({
  event: "nebula://event",
  payload: { Snapshot: { projects, worktrees: [], agents: [], terminals: [] } },
});

describe("the quiet connections to the other machines", () => {
  it("opens one socket per other paired machine, sends connect, keeps its projects and attaches nothing", async () => {
    const { q, made, remotes } = setup();
    q.sync([host("pc"), host("mac"), host("air")], "pc");
    expect(made.map((w) => w.url)).toEqual(["wss://mac.ts.net:7443/ws", "wss://air.ts.net:7443/ws"]);
    expect(made[0].headers).toEqual({ Authorization: "Bearer t-mac" });
    made[0].open();
    await flush();
    expect(sent(made[0])).toEqual([{ id: 1, cmd: "connect", args: {} }]);
    made[0].reply({ id: 1, ok: 7 });
    made[0].reply(snapshot(project("p1", "garden")));
    expect(Object.keys(remotes().mac.world.projects)).toEqual(["p1"]);
    expect(remoteOnline(remotes().mac)).toBe(true);
    expect(remoteOnline(remotes().air)).toBe(false);
    await flush();
    expect(sent(made[0]).map((m) => m.cmd)).toEqual(["connect"]);
  });

  it("a daemon already connected on that socket is opened afresh", async () => {
    const { q, made } = setup();
    q.sync([host("pc"), host("mac")], "pc");
    made[0].open();
    await flush();
    made[0].reply({ id: 1, err: "already connected" });
    await flush();
    expect(sent(made[0])[1]).toEqual({ id: 2, cmd: "connect", args: { replace: true } });
  });

  it("a drop keeps what it knew, marked offline, and comes back with the backoff", async () => {
    const { q, made, c, remotes } = setup();
    q.sync([host("pc"), host("mac")], "pc");
    made[0].open();
    made[0].reply(snapshot(project("p1", "garden")));
    made[0].drop();
    expect(remotes().mac.socket).toBe("down");
    expect(remoteOnline(remotes().mac)).toBe(false);
    expect(Object.keys(remotes().mac.world.projects)).toEqual(["p1"]);
    c.advance(FIRST_BACKOFF_MS - 1);
    expect(made).toHaveLength(1);
    c.advance(1);
    expect(made).toHaveLength(2);
  });

  it("a machine removed, or switched to, loses its quiet socket and what it knew", () => {
    const { q, made, remotes } = setup();
    q.sync([host("pc"), host("mac"), host("air")], "pc");
    made[0].open();
    made[0].reply(snapshot(project("p1", "garden")));
    q.sync([host("pc"), host("air")], "pc");
    expect(made[0].closed).toBe(true);
    expect(Object.keys(remotes())).toEqual(["air"]);
    q.sync([host("pc"), host("air")], "air");
    expect(made[1].closed).toBe(true);
    // pc is no longer the current machine: it gets one.
    expect(made.map((w) => w.url)).toEqual(["wss://mac.ts.net:7443/ws", "wss://air.ts.net:7443/ws", "wss://pc.ts.net:7443/ws"]);
  });

  it("a new address or token opens a new socket; a rename doesn't", () => {
    const { q, made } = setup();
    q.sync([host("pc"), host("mac")], "pc");
    q.sync([host("pc"), host("mac", { name: "MacBook" })], "pc");
    expect(made).toHaveLength(1);
    q.sync([host("pc"), host("mac", { address: "mac.lan:7443" })], "pc");
    expect(made[0].closed).toBe(true);
    expect(made.map((w) => w.url)).toEqual(["wss://mac.ts.net:7443/ws", "wss://mac.lan:7443/ws"]);
  });

  it("in the background every socket closes and nothing retries; back in front they reconnect", () => {
    const { q, made, c, remotes } = setup();
    q.sync([host("pc"), host("mac")], "pc");
    made[0].open();
    made[0].reply(snapshot(project("p1", "garden")));
    q.pause();
    expect(made[0].closed).toBe(true);
    c.advance(60_000);
    expect(made).toHaveLength(1);
    expect(Object.keys(remotes().mac.world.projects)).toEqual(["p1"]);
    // A machine paired meanwhile waits for the app to come back too.
    q.sync([host("pc"), host("mac"), host("air")], "pc");
    expect(made).toHaveLength(1);
    q.resume();
    expect(made.slice(1).map((w) => w.url)).toEqual(["wss://mac.ts.net:7443/ws", "wss://air.ts.net:7443/ws"]);
  });
});
