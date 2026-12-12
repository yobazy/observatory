import { describe, expect, it } from "vitest";
import { HubSocket, MAX_BACKOFF_MS, PING_DEADLINE_MS, PING_EVERY_MS } from "@/api/socket";
import { FakeWs, clock } from "./fakeSocket";

function setup() {
  const made: FakeWs[] = [];
  const c = clock();
  const s = new HubSocket("wss://pc:7443/ws", { Authorization: "Bearer t" }, (u, h) => {
    const ws = new FakeWs(u, h);
    made.push(ws);
    return ws;
  }, c);
  const states: string[] = [];
  s.onState((st) => states.push(st));
  return { s, made, c, states };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the hub socket", () => {
  it("opens with the token and answers a request under its id", async () => {
    const { s, made } = setup();
    s.start();
    expect(made[0].url).toBe("wss://pc:7443/ws");
    expect(made[0].headers).toEqual({ Authorization: "Bearer t" });
    const answer = s.invoke("connect");
    made[0].open();
    expect(JSON.parse(made[0].sent[0])).toEqual({ id: 1, cmd: "connect", args: {} });
    made[0].reply({ id: 1, ok: 4242 });
    await expect(answer).resolves.toBe(4242);
  });

  it("an error comes back as the server's words", async () => {
    const { s, made } = setup();
    s.start();
    made[0].open();
    const answer = s.invoke("send", { request: "Subscribe" });
    made[0].reply({ id: 1, err: "Not connected to the nebula daemon." });
    await expect(answer).rejects.toThrow("Not connected to the nebula daemon.");
  });

  it("hands events to their listeners", () => {
    const { s, made } = setup();
    const got: unknown[] = [];
    s.on("nebula://link", (p) => got.push(p));
    s.start();
    made[0].open();
    made[0].reply({ event: "nebula://link", payload: { state: "connected", daemonPid: 7 } });
    made[0].reply({ event: "nebula://pty", payload: {} });
    expect(got).toEqual([{ state: "connected", daemonPid: 7 }]);
  });

  it("a drop fails what was in flight, says so, and comes back with a growing backoff", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    const inFlight = s.invoke("thread_transcript");
    made[0].drop();
    await expect(inFlight).rejects.toThrow("Lost the connection.");
    expect(states).toEqual(["connecting", "up", "down"]);
    c.advance(499);
    expect(made).toHaveLength(1);
    c.advance(1);
    expect(made).toHaveLength(2);
    made[1].drop();
    c.advance(999);
    expect(made).toHaveLength(2);
    c.advance(1);
    expect(made).toHaveLength(3);
    // Never longer than the cap.
    for (let i = 0; i < 8; i++) {
      made[made.length - 1].drop();
      c.advance(MAX_BACKOFF_MS);
    }
    expect(made).toHaveLength(11);
  });

  it("retryNow skips the wait, and an open resets the backoff", () => {
    const { s, made, c } = setup();
    s.start();
    made[0].drop();
    made.length && c.advance(500);
    made[1].drop();
    s.retryNow();
    expect(made).toHaveLength(3);
    made[2].open();
    made[2].drop();
    c.advance(500);
    expect(made).toHaveLength(4);
  });

  it("a ping left unanswered counts the socket dead", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    c.advance(PING_EVERY_MS);
    expect(JSON.parse(made[0].sent[0]).cmd).toBe("ping");
    c.advance(PING_DEADLINE_MS);
    expect(states[states.length - 1]).toBe("down");
    expect(made[0].closed).toBe(true);
  });

  it("an answered ping keeps it up and pings again", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    c.advance(PING_EVERY_MS);
    made[0].reply({ id: 1, ok: "pong" });
    await flush();
    c.advance(PING_DEADLINE_MS);
    expect(states[states.length - 1]).toBe("up");
    c.advance(PING_EVERY_MS);
    expect(made[0].sent.map((m) => JSON.parse(m).cmd)).toEqual(["ping", "ping"]);
  });

  it("stop closes for good: no reconnect after", () => {
    const { s, made, c } = setup();
    s.start();
    made[0].open();
    s.stop();
    c.advance(60_000);
    expect(made).toHaveLength(1);
    s.retryNow();
    expect(made).toHaveLength(1);
  });

  it("a revoked pairing (close 4401) stops retrying and says pair again", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    const inFlight = s.invoke("connect");
    made[0].drop(4401);
    await expect(inFlight).rejects.toThrow("Pair again.");
    expect(states[states.length - 1]).toBe("revoked");
    c.advance(60_000);
    expect(made).toHaveLength(1);
  });

  it("a request before any socket is refused at once", async () => {
    const { s } = setup();
    await expect(s.invoke("ping")).rejects.toThrow("Not connected.");
  });
});
