import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HubSocket, MAX_BACKOFF_MS, PING_DEADLINE_MS, PING_EVERY_MS } from "../src/hub/socket.ts";
import { FakeWs, clock } from "./fakeSocket.mjs";

function setup() {
  const made = [];
  const c = clock();
  const s = new HubSocket("wss://pc:7443/ws", { Authorization: "Bearer t" }, (u, h) => {
    const ws = new FakeWs(u, h);
    made.push(ws);
    return ws;
  }, c);
  const states = [];
  s.onState((st) => states.push(st));
  return { s, made, c, states };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the hub socket", () => {
  it("opens with the token and answers a request under its id", async () => {
    const { s, made } = setup();
    s.start();
    assert.equal(made[0].url, "wss://pc:7443/ws");
    assert.deepEqual(made[0].headers, { Authorization: "Bearer t" });
    const answer = s.invoke("connect");
    made[0].open();
    assert.deepEqual(JSON.parse(made[0].sent[0]), { id: 1, cmd: "connect", args: {} });
    made[0].reply({ id: 1, ok: 4242 });
    assert.equal(await answer, 4242);
  });

  it("an error comes back as the server's words", async () => {
    const { s, made } = setup();
    s.start();
    made[0].open();
    const answer = s.invoke("send", { request: "Subscribe" });
    made[0].reply({ id: 1, err: "Not connected to the nebula daemon." });
    await assert.rejects(answer, (e) => String(e.message).includes("Not connected to the nebula daemon."));
  });

  it("hands events to their listeners", () => {
    const { s, made } = setup();
    const got = [];
    s.on("nebula://link", (p) => got.push(p));
    s.start();
    made[0].open();
    made[0].reply({ event: "nebula://link", payload: { state: "connected", daemonPid: 7 } });
    made[0].reply({ event: "nebula://pty", payload: {} });
    assert.deepEqual(got, [{ state: "connected", daemonPid: 7 }]);
  });

  it("a drop fails what was in flight, says so, and comes back with a growing backoff", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    const inFlight = s.invoke("thread_transcript");
    made[0].drop();
    await assert.rejects(inFlight, (e) => String(e.message).includes("Lost the connection."));
    assert.deepEqual(states, ["connecting", "up", "down"]);
    c.advance(499);
    assert.equal(made.length, 1);
    c.advance(1);
    assert.equal(made.length, 2);
    made[1].drop();
    c.advance(999);
    assert.equal(made.length, 2);
    c.advance(1);
    assert.equal(made.length, 3);
    // Never longer than the cap.
    for (let i = 0; i < 8; i++) {
      made[made.length - 1].drop();
      c.advance(MAX_BACKOFF_MS);
    }
    assert.equal(made.length, 11);
  });

  it("retryNow skips the wait, and an open resets the backoff", () => {
    const { s, made, c } = setup();
    s.start();
    made[0].drop();
    made.length && c.advance(500);
    made[1].drop();
    s.retryNow();
    assert.equal(made.length, 3);
    made[2].open();
    made[2].drop();
    c.advance(500);
    assert.equal(made.length, 4);
  });

  it("a ping left unanswered counts the socket dead", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    c.advance(PING_EVERY_MS);
    assert.equal(JSON.parse(made[0].sent[0]).cmd, "ping");
    c.advance(PING_DEADLINE_MS);
    assert.equal(states[states.length - 1], "down");
    assert.equal(made[0].closed, true);
  });

  it("a socket still bringing other answers in isn't dead while its ping waits behind them; one that goes quiet is", async () => {
    // A busy link (the phone's Decisions tab reading many transcripts from
    // one machine) delays the pong behind big answers: the socket was
    // dropped every 29 s and every request in flight failed with it.
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    c.advance(PING_EVERY_MS);
    for (let i = 0; i < 3; i++) {
      c.advance(PING_DEADLINE_MS - 1000);
      made[0].reply({ event: "nebula://event", payload: { Busy: i } });
    }
    assert.equal(states[states.length - 1], "up");
    assert.equal(made[0].closed, false);
    // Quiet for a whole deadline after the last answer: dead.
    c.advance(2 * PING_DEADLINE_MS);
    assert.ok(states.includes("down"));
    assert.equal(made[0].closed, true);
  });

  it("an answered ping keeps it up and pings again", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    c.advance(PING_EVERY_MS);
    made[0].reply({ id: 1, ok: "pong" });
    await flush();
    c.advance(PING_DEADLINE_MS);
    assert.equal(states[states.length - 1], "up");
    c.advance(PING_EVERY_MS);
    assert.deepEqual(made[0].sent.map((m) => JSON.parse(m).cmd), ["ping", "ping"]);
  });

  it("stop closes for good: no reconnect after", () => {
    const { s, made, c } = setup();
    s.start();
    made[0].open();
    s.stop();
    c.advance(60_000);
    assert.equal(made.length, 1);
    s.retryNow();
    assert.equal(made.length, 1);
  });

  it("a revoked pairing (close 4401) stops retrying and says pair again", async () => {
    const { s, made, c, states } = setup();
    s.start();
    made[0].open();
    const inFlight = s.invoke("connect");
    made[0].drop(4401);
    await assert.rejects(inFlight, (e) => String(e.message).includes("Pair again."));
    assert.equal(states[states.length - 1], "revoked");
    c.advance(60_000);
    assert.equal(made.length, 1);
  });

  it("a request before any socket is refused at once", async () => {
    const { s } = setup();
    await assert.rejects(s.invoke("ping"), (e) => String(e.message).includes("Not connected."));
  });
});
