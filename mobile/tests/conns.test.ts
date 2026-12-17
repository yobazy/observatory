import { beforeEach, describe, expect, it, vi } from "vitest";
import { HubSocket, REVOKED_CLOSE } from "@/api/socket";
import type { Host } from "@/api/hosts";
import type { Hello } from "@/api/api";
import { createConns, useConns, whenReady, conn } from "@/nebula/conns";
import { getApp, liveOf, setApp } from "@/nebula/store";
import { FakeWs, clock } from "./fakeSocket";
import { agent, project, worktree } from "./fixtures";

const host = (id: string, over: Partial<Host> = {}): Host => ({ id, name: id, address: `${id}.ts.net:7443`, token: `t-${id}`, deviceId: null, pairedAt: 0, ...over });

function setup() {
  const made: FakeWs[] = [];
  const c = clock();
  const hellos: string[] = [];
  const conns = createConns({
    make: (h) =>
      new HubSocket(`wss://${h.address}/ws`, { Authorization: `Bearer ${h.token}` }, (u, hd) => {
        const ws = new FakeWs(u, hd);
        made.push(ws);
        return ws;
      }, c),
    hello: async (h) => {
      hellos.push(h.id);
      return { app: "observatory", name: `${h.id}-machine`, version: "0", protocol: 1, features: { dictation: h.id === "mac" } } as Hello;
    },
    now: () => 1_000,
  });
  useConns(conns);
  const sock = (address: string) => made.filter((w) => w.url === `wss://${address}/ws` && !w.closed).at(-1)!;
  return { conns, made, c, hellos, sock };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const sent = (ws: FakeWs) => ws.sent.map((m) => JSON.parse(m) as { id: number; cmd: string; args: Record<string, unknown> });
const snapshot = (agents: ReturnType<typeof agent>[]) => ({
  event: "nebula://event",
  payload: { Snapshot: { projects: [project("p1", "garden")], worktrees: [worktree("w1", "p1")], agents, terminals: [] } },
});

/** Bring a machine's socket up and its daemon in, with these threads. */
async function up(ws: FakeWs, agents: ReturnType<typeof agent>[]) {
  ws.open();
  await flush();
  const connect = sent(ws).find((m) => m.cmd === "connect")!;
  ws.reply({ id: connect.id, ok: 7 });
  ws.reply(snapshot(agents));
  await flush();
}

beforeEach(() => setApp({ live: {}, hosts: [], focus: null, origins: {}, lastHost: null, booted: true }));

describe("a connection to every paired machine", () => {
  it("opens one each, and keeps each machine's world, hello and prefs apart", async () => {
    const { conns, made, sock, hellos } = setup();
    const hosts = [host("pc"), host("mac")];
    setApp({ hosts });
    conns.sync(hosts);
    expect(made.map((w) => w.url)).toEqual(["wss://pc.ts.net:7443/ws", "wss://mac.ts.net:7443/ws"]);
    await up(sock("pc.ts.net:7443"), [agent("agent-1", "w1", { name: "pc's" })]);
    await up(sock("mac.ts.net:7443"), [agent("agent-1", "w1", { name: "mac's" })]);
    expect(liveOf(getApp(), "pc").world.agents["agent-1"].name).toBe("pc's");
    expect(liveOf(getApp(), "mac").world.agents["agent-1"].name).toBe("mac's");
    expect(hellos.sort()).toEqual(["mac", "pc"]);
    expect(liveOf(getApp(), "mac").hello?.features?.dictation).toBe(true);
    expect(liveOf(getApp(), "pc").hello?.features?.dictation).toBe(false);
    // Each asks its own desktop's prefs and leads once its world is in.
    const pc = sock("pc.ts.net:7443");
    const pcAsk = sent(pc).find((m) => m.cmd === "read_desktop_prefs")!;
    const roster = sent(pc).find((m) => m.cmd === "lead_roster")!;
    pc.reply({ id: pcAsk.id, ok: { taskPriorities: { "agent-1": "urgent" } } });
    pc.reply({ id: roster.id, ok: { leads: [{ id: "agent-1", kind: "lead", project: "p1", level: 2 }] } });
    await flush();
    expect(liveOf(getApp(), "pc").prefs.taskPriorities).toEqual({ "agent-1": "urgent" });
    expect(liveOf(getApp(), "pc").prefs.leadRoster).toEqual([{ id: "agent-1", kind: "lead", project: "p1", level: 2 }]);
    expect(liveOf(getApp(), "mac").prefs).toEqual({});
  });

  it("a request goes to its own machine, and its Ack comes back from there", async () => {
    const { conns, sock } = setup();
    const hosts = [host("pc"), host("mac")];
    setApp({ hosts });
    conns.sync(hosts);
    await up(sock("pc.ts.net:7443"), []);
    await up(sock("mac.ts.net:7443"), []);
    const asked = conn("mac").request("RestartAgent", { id: "agent-1" });
    await flush();
    const mac = sock("mac.ts.net:7443");
    const req = sent(mac).find((m) => m.cmd === "send")!;
    expect(req.args).toEqual({ request: { RestartAgent: { id: "agent-1", req_id: 1 } } });
    expect(sent(sock("pc.ts.net:7443")).some((m) => m.cmd === "send")).toBe(false);
    // The pc's Ack for its own request 1 settles nothing on the mac.
    sock("pc.ts.net:7443").reply({ event: "nebula://event", payload: { Ack: { req_id: 1, created: null } } });
    mac.reply({ event: "nebula://event", payload: { Ack: { req_id: 1, created: { Agent: "agent-1" } } } });
    await expect(asked).resolves.toEqual({ Agent: "agent-1" });
  });

  it("all close in the background and come back in front", async () => {
    const { conns, made } = setup();
    const hosts = [host("pc"), host("mac")];
    setApp({ hosts });
    conns.sync(hosts);
    made.forEach((w) => w.open());
    conns.pause();
    expect(made.map((w) => w.closed)).toEqual([true, true]);
    expect(made).toHaveLength(2);
    conns.resume();
    expect(made.slice(2).map((w) => w.url)).toEqual(["wss://pc.ts.net:7443/ws", "wss://mac.ts.net:7443/ws"]);
  });

  it("a machine that removed this phone stops; the other stays connected", async () => {
    const { conns, sock, c, made } = setup();
    const hosts = [host("pc"), host("mac")];
    setApp({ hosts });
    conns.sync(hosts);
    await up(sock("pc.ts.net:7443"), [agent("agent-1", "w1")]);
    await up(sock("mac.ts.net:7443"), [agent("agent-1", "w1")]);
    const waiting = conn("mac").request("ArchiveAgent", { id: "agent-1" });
    await flush();
    sock("mac.ts.net:7443").drop(REVOKED_CLOSE);
    await expect(waiting).rejects.toThrow("removed from that machine");
    expect(liveOf(getApp(), "mac").socket).toBe("revoked");
    c.advance(15_000);
    expect(made.filter((w) => w.url.includes("mac"))).toHaveLength(1);
    expect(liveOf(getApp(), "pc").socket).toBe("up");
    expect(liveOf(getApp(), "pc").world.link.state).toBe("connected");
    await expect(whenReady("mac", 1_000)).rejects.toThrow("mac removed this phone. Pair again.");
  });

  it("whenReady waits for that machine's Snapshot, not another's", async () => {
    const { conns, sock } = setup();
    const hosts = [host("pc"), host("mac")];
    setApp({ hosts });
    conns.sync(hosts);
    let done = false;
    const ready = whenReady("mac").then(() => (done = true));
    await up(sock("pc.ts.net:7443"), []);
    expect(done).toBe(false);
    await up(sock("mac.ts.net:7443"), []);
    await ready;
    expect(done).toBe(true);
    await expect(whenReady("air")).rejects.toThrow("isn't paired");
  });

  it("removing a machine closes its socket and fails what was waiting on it", async () => {
    const { conns, sock } = setup();
    const hosts = [host("pc"), host("mac")];
    setApp({ hosts });
    conns.sync(hosts);
    await up(sock("mac.ts.net:7443"), []);
    const mac = sock("mac.ts.net:7443");
    const waiting = conn("mac").request("RestartAgent", { id: "agent-1" });
    await flush();
    setApp({ hosts: [hosts[0]] });
    conns.sync([hosts[0]]);
    expect(mac.closed).toBe(true);
    await expect(waiting).rejects.toThrow();
    expect(Object.keys(getApp().live)).toEqual(["pc"]);
  });

  it("nebula restarting behind a server that stays up is asked for again until it answers", async () => {
    vi.useFakeTimers();
    try {
      const { conns, sock } = setup();
      const hosts = [host("pc")];
      setApp({ hosts });
      conns.sync(hosts);
      const ws = sock("pc.ts.net:7443");
      const asks = () => sent(ws).filter((m) => m.cmd === "connect");
      ws.open();
      await vi.advanceTimersByTimeAsync(0);
      ws.reply({ id: asks()[0].id, ok: 7 });
      ws.reply(snapshot([agent("agent-1", "w1")]));
      ws.reply({ event: "nebula://link", payload: { state: "disconnected", reason: "nebula went away" } });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(asks()).toHaveLength(2);
      ws.reply({ id: asks()[1].id, err: "no daemon" });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(asks()).toHaveLength(3);
      ws.reply({ id: asks()[2].id, ok: 8 });
      ws.reply(snapshot([agent("agent-1", "w1")]));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(liveOf(getApp(), "pc").world.link.state).toBe("connected");
      expect(asks()).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
