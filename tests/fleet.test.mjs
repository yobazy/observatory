// The desktop paired with other machines (S76): its sidebar by project
// across machines, the Pair form's address, code and link, and the remote
// machines' connections from /hello to a revoked socket.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { acrossMachines, NONE } from "../src/nebula/fleet/across.ts";
import { LOCAL, localMachine } from "../src/nebula/fleet/local.ts";
import { machineUrl, pairInput, unpairedPeers } from "../src/nebula/fleet/pairing.ts";
import { HELLO_RETRY_MS, pairedTwice, remoteSocket, RemoteFleet } from "../src/nebula/fleet/remote.ts";
import { Origins, ORIGINS_KEY } from "../src/nebula/fleet/origins.ts";
import { originKey } from "../src/nebula/projectGroups.ts";
import { agent, project, worktree } from "./hubFixtures.mjs";
import { clock, FakeWs } from "./fakeSocket.mjs";

const byId = (...rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
const world = (projects, worktrees, agents) => ({ projects: byId(...projects), worktrees: byId(...worktrees), agents: byId(...agents) });
const flush = () => new Promise((r) => setImmediate(r));

describe("the sidebar by project across machines", () => {
  // This Mac: garden (from GitHub) and notes (no remote), each with an
  // agent-1. pc: garden by ssh with its own agent-1 and an archived one, and
  // tools, which this Mac doesn't have.
  const here = localMachine({
    ...world(
      [project("p-garden", "garden"), project("p-notes", "notes", 1)],
      [worktree("w-garden", "p-garden"), worktree("w-notes", "p-notes")],
      [agent("agent-1", "w-garden"), agent("agent-2", "w-notes")],
    ),
    link: { state: "connected", daemonPid: 1 },
    loaded: true,
    prefs: {},
  });
  const pc = {
    hostId: "m-pc",
    name: "pc",
    online: true,
    world: world(
      [project("q-garden", "garden"), project("q-tools", "tools", 1)],
      [worktree("v-garden", "q-garden"), worktree("v-fix", "q-garden", "fix-login"), worktree("v-tools", "q-tools")],
      [
        agent("agent-1", "v-garden", { status_changed_at: 10 }),
        agent("agent-2", "v-fix", { status: "needs_feedback", status_changed_at: 20, recent_prompts: [{ text: "x", submitted_at: 50 }] }),
        agent("agent-3", "v-garden", { archived: true }),
        agent("agent-4", "v-tools"),
      ],
    ),
  };
  const origins = {
    [originKey(LOCAL, "p-garden")]: { url: "https://github.com/acme/garden.git", slug: null },
    [originKey(LOCAL, "p-notes")]: { url: null, slug: null },
    [originKey("m-pc", "q-garden")]: { url: "git@github.com:acme/garden.git", slug: null },
    [originKey("m-pc", "q-tools")]: { url: "https://github.com/acme/tools", slug: null },
  };

  it("a project on this Mac gains the other machine's threads, marked by machine, colliding ids kept apart", () => {
    const got = acrossMachines(here, [pc], origins);
    assert.deepEqual(Object.keys(got.elsewhere), ["p-garden"]);
    const garden = got.elsewhere["p-garden"];
    assert.deepEqual(garden.machines, ["pc"]);
    // pc's own agent-1 and agent-2, not this Mac's agent-1, not the archived one.
    assert.deepEqual(
      garden.threads.map((t) => `${t.key} ${t.hostName} ${t.worktree.branch}`),
      ["m-pc/agent-2 pc fix-login", "m-pc/agent-1 pc main"],
    );
  });

  it("a project only on the other machine follows as its own row, with its threads", () => {
    const got = acrossMachines(here, [pc], origins);
    assert.deepEqual(
      got.remote.map((r) => ({ key: r.group.key, name: r.group.name, where: r.group.locations.map((l) => l.hostName), threads: r.threads.map((t) => t.key) })),
      [{ key: "github:acme/tools", name: "tools", where: ["pc"], threads: ["m-pc/agent-4"] }],
    );
  });

  it("before the origins are known, each machine's project stands alone", () => {
    const got = acrossMachines(here, [pc], {});
    assert.deepEqual(got.elsewhere, {});
    assert.deepEqual(
      got.remote.map((r) => r.group.key),
      ["local:m-pc:q-garden", "local:m-pc:q-tools"],
    );
  });

  it("with no other machine, nothing changes", () => {
    assert.equal(acrossMachines(here, [], origins), NONE);
  });

  it("this Mac is online only once its daemon's snapshot is in", () => {
    const s = { projects: {}, worktrees: {}, agents: {}, prefs: { taskPriorities: { "agent-1": "p1" } } };
    assert.equal(localMachine({ ...s, loaded: false, link: { state: "connected", daemonPid: 1 } }).online, false);
    assert.equal(localMachine({ ...s, loaded: true, link: { state: "disconnected", reason: "x" } }).online, false);
    const m = localMachine({ ...s, loaded: true, link: { state: "connected", daemonPid: 1 } });
    assert.equal(m.online, true);
    assert.equal(m.hostId, LOCAL);
    assert.deepEqual(m.taskPriorities, { "agent-1": "p1" });
  });
});

describe("pairing from Settings", () => {
  it("a pasted observatory://pair link fills the address and the code, in either field", () => {
    const link = "observatory://pair?host=pc.example.ts.net:7443&code=AB12-CD34";
    assert.deepEqual(pairInput(link, ""), { url: "https://pc.example.ts.net:7443", code: "AB12CD34" });
    assert.deepEqual(pairInput("", ` ${link} `), { url: "https://pc.example.ts.net:7443", code: "AB12CD34" });
  });

  it("a typed address and code: tailnet addresses go over https, a plain http one stays as it is", () => {
    assert.deepEqual(pairInput("pc.example.ts.net", "ab12 cd34"), { url: "https://pc.example.ts.net:7443", code: "AB12CD34" });
    assert.deepEqual(pairInput("https://mac.example.ts.net:8443/", "WXYZ"), { url: "https://mac.example.ts.net:8443", code: "WXYZ" });
    assert.deepEqual(pairInput("http://127.0.0.1:7685", "WXYZ"), { url: "http://127.0.0.1:7685", code: "WXYZ" });
    assert.equal(machineUrl("http://localhost"), "http://localhost");
  });

  it("says what's wrong with an address or a code", () => {
    assert.deepEqual(pairInput("", "WXYZ"), { error: "Which machine? Give its address." });
    assert.deepEqual(pairInput("pc example", "WXYZ"), { error: "pc example isn't an address. Write it as pc.example.ts.net:7443." });
    assert.deepEqual(pairInput("pc.example.ts.net", "x"), { error: "Give the code `observatory pair` shows on that machine." });
    assert.equal(machineUrl("file:///etc/passwd"), null);
  });

  it("each of S47's machines not paired yet is offered with its address", () => {
    const peers = [
      { name: "pc", url: "https://pc.example.ts.net:7443" },
      { name: "studio", url: "https://studio.example.ts.net:7443" },
    ];
    const paired = [{ id: "m1", name: "pc", url: "https://PC.example.ts.net:7443" }];
    assert.deepEqual(unpairedPeers(peers, paired), [{ name: "studio", url: "https://studio.example.ts.net:7443" }]);
  });
});

describe("the remote machines' connections", () => {
  const PC = { id: "m-pc", name: "pc", url: "https://pc.example.ts.net:7443" };
  const OK = { revoked: false, hello: { name: "pc", socketProtocol: "observatory" } };

  /** A fleet with a scripted /hello and token, sockets on fakes and a clock. */
  function setup({ hello = async () => OK, token = async () => "tok" } = {}) {
    const time = clock();
    const sockets = [];
    const asked = [];
    const views = [];
    const fleet = new RemoteFleet({
      hello: (url) => {
        asked.push(url);
        return hello(url);
      },
      token,
      socket: (url, t) =>
        remoteSocket(
          url,
          t,
          (u, protocols) => {
            const ws = new FakeWs(u, protocols);
            sockets.push(ws);
            return ws;
          },
          time,
        ),
      onChange: (m) => views.push(m),
      timers: time,
      now: () => 0,
    });
    const last = () => views.at(-1) ?? [];
    return { fleet, sockets, asked, time, last };
  }

  it("a paired machine's socket carries its token as a subprotocol, connects, and is up once its snapshot is in", async () => {
    const { fleet, sockets, last } = setup();
    fleet.sync([PC]);
    assert.equal(last()[0].status, "hello");
    await flush();
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].url, "wss://pc.example.ts.net:7443/ws");
    assert.deepEqual(sockets[0].headers, ["observatory", "bearer.tok"]);
    sockets[0].open();
    assert.deepEqual(JSON.parse(sockets[0].sent[0]), { id: 1, cmd: "connect", args: {} });
    sockets[0].reply({ id: 1, ok: null });
    sockets[0].reply({ event: "nebula://event", payload: { Snapshot: { projects: [project("q", "garden")], worktrees: [], agents: [], terminals: [] } } });
    await flush();
    assert.equal(last()[0].status, "up");
    assert.equal(last()[0].online, true);
    assert.equal(last()[0].helloName, "pc");
    assert.deepEqual(Object.keys(last()[0].live.world.projects), ["q"]);
  });

  it("a revoke from the other side (4401) says pair again and stops trying", async () => {
    const { fleet, sockets, last, time } = setup();
    fleet.sync([PC]);
    await flush();
    sockets[0].open();
    sockets[0].drop(4401);
    assert.equal(last()[0].status, "revoked");
    assert.equal(last()[0].reason, "pc removed this Mac · Pair again");
    time.advance(60_000);
    assert.equal(sockets.length, 1);
  });

  it("a machine removed from the list loses its socket", async () => {
    const { fleet, sockets, last } = setup();
    fleet.sync([PC]);
    await flush();
    sockets[0].open();
    fleet.sync([]);
    assert.equal(sockets[0].closed, true);
    assert.deepEqual(last(), []);
  });

  it("a token /hello refuses, or a server too old for a webview's socket, opens no socket", async () => {
    const revoked = setup({ hello: async () => ({ revoked: true, hello: null }) });
    revoked.fleet.sync([PC]);
    await flush();
    assert.equal(revoked.sockets.length, 0);
    assert.equal(revoked.last()[0].status, "revoked");
    assert.equal(revoked.last()[0].reason, "pc removed this Mac · Pair again");

    const old = setup({ hello: async () => ({ revoked: false, hello: { name: "pc" } }) });
    old.fleet.sync([PC]);
    await flush();
    assert.equal(old.sockets.length, 0);
    assert.equal(old.last()[0].status, "old");
    assert.equal(old.last()[0].reason, "Update Observatory on pc to see its threads here");

    const untokened = setup({ token: async () => null });
    untokened.fleet.sync([PC]);
    await flush();
    assert.equal(untokened.sockets.length, 0);
    assert.equal(untokened.last()[0].status, "unpaired");
  });

  it("a machine that doesn't answer its /hello is asked again later", async () => {
    let up = false;
    const { fleet, sockets, asked, last, time } = setup({
      hello: async () => {
        if (!up) throw new Error("It didn't answer.");
        return OK;
      },
    });
    fleet.sync([PC]);
    await flush();
    assert.equal(last()[0].status, "unreached");
    assert.equal(last()[0].reason, "It didn't answer.");
    up = true;
    time.advance(HELLO_RETRY_MS - 1);
    assert.equal(asked.length, 1);
    time.advance(1);
    await flush();
    assert.equal(asked.length, 2);
    assert.equal(sockets.length, 1);
  });

  it("paired again after a revoke, it asks afresh and connects with the new token", async () => {
    let token = "old";
    const { fleet, sockets, last } = setup({ token: async () => token });
    fleet.sync([PC]);
    await flush();
    sockets[0].open();
    sockets[0].drop(4401);
    token = "new";
    fleet.recheck(PC.id);
    await flush();
    assert.equal(sockets.length, 2);
    assert.deepEqual(sockets[1].headers, ["observatory", "bearer.new"]);
    assert.equal(last()[0].status, "connecting");
  });

  it("two entries whose /hello says the same name are one machine paired twice", () => {
    const m = (id, helloName) => ({ machine: { id, name: id, url: `https://${id}` }, helloName });
    assert.deepEqual([...pairedTwice([m("a", "pc"), m("b", "studio"), m("c", "PC"), m("d", null)])].sort(), ["a", "c"]);
  });

  it("a plain http machine (the sandbox's) gets a ws socket", () => {
    const s = remoteSocket("http://127.0.0.1:7685", "t", (u, p) => new FakeWs(u, p));
    assert.equal(s.url, "ws://127.0.0.1:7685/ws");
  });
});

describe("where each machine's projects came from", () => {
  const memory = () => {
    const data = {};
    return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) };
  };

  it("asks git_origin once per project, gh only when the URL isn't GitHub's, and keeps the answers", async () => {
    const calls = [];
    const answers = { "/r/garden": "git@github.com:acme/garden.git", "/r/notes": "https://git.example.com/me/notes" };
    const store = memory();
    const o = new Origins(async (host, cmd, args) => {
      calls.push(`${host} ${cmd} ${args.path}`);
      return cmd === "git_origin" ? (answers[args.path] ?? null) : "me/notes";
    }, store);
    const m = { hostId: "m-pc", online: true, world: { projects: byId(project("a", "garden"), project("b", "notes")) } };
    o.want([m, { ...m, hostId: "off", online: false }]);
    o.want([m]);
    await flush();
    assert.deepEqual(calls, ["m-pc git_origin /r/garden", "m-pc git_origin /r/notes", "m-pc gh_repo_slug /r/notes"]);
    assert.deepEqual(o.get()[originKey("m-pc", "b")], { url: "https://git.example.com/me/notes", slug: "me/notes" });
    assert.deepEqual(JSON.parse(store.data[ORIGINS_KEY])[originKey("m-pc", "a")], { url: "git@github.com:acme/garden.git", slug: null });
    // Read back on the next start; a machine no longer paired is forgotten.
    const again = new Origins(async () => assert.fail("asked again"), store);
    again.keepOnly(new Set(["local"]));
    assert.deepEqual(again.get(), {});
  });
});
