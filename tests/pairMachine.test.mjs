// Pairing the desktop with another machine (S76), folded into Settings ›
// Machines' list (S44): the Pair form's address, code and link, a paired
// machine joining the list or marking its entry, the S76 builds' pref moved
// in, and the socket offering the token as a subprotocol.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { machineUrl, pairInput } from "../src/nebula/machinePair.ts";
import { machineList, migrateMachines, withPaired } from "../src/nebula/machines.ts";
import { hubSocket } from "../src/web/socket.ts";
import { fakeHub } from "./fixtures/fakeHub.mjs";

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

});

describe("a paired machine in the list", () => {
  const pc = { name: "pc", url: "https://pc.example.ts.net:7443" };

  it("a machine already listed is marked paired and keeps its name", () => {
    const list = withPaired([pc], "https://PC.example.ts.net:7443", { name: "workstation", device: "d1" });
    assert.deepEqual(list, [{ ...pc, device: "d1" }]);
  });

  it("a new machine joins under the name it gives itself, kept apart from the others and this machine", () => {
    const studio = "https://studio.example.ts.net:7443";
    assert.deepEqual(withPaired([pc], studio, { name: "studio", device: "d2" }), [pc, { name: "studio", url: studio, device: "d2" }]);
    assert.equal(withPaired([pc], studio, { name: "pc", device: "d2" })[1].name, "pc 2");
    assert.equal(withPaired([pc], studio, { name: "Mac", device: "d2" }, "mac")[1].name, "Mac 2");
    assert.equal(withPaired([], studio, { name: "a=b,c", device: "d2" })[0].name, "a-b-c");
    assert.equal(withPaired([], studio, { name: "", device: "" })[0].name, "machine");
    assert.equal(withPaired([], studio, { name: "x", device: "" })[0].device, undefined);
  });

  it("the S76 builds' paired machines move into the list once, and their pref goes", () => {
    const moved = migrateMachines({
      machineList: [pc],
      pairedMachines: [
        { id: "m1", name: "pc", url: "https://pc.example.ts.net:7443/", device: "d1" },
        { id: "m2", name: "studio", url: "https://studio.example.ts.net:7443", device: "d2" },
        { id: "m3", name: "bad", url: "file:///etc" },
      ],
    });
    assert.deepEqual(moved, {
      machineList: [
        { ...pc, device: "d1" },
        { name: "studio", url: "https://studio.example.ts.net:7443", device: "d2" },
      ],
      pairedMachines: undefined,
    });
    assert.equal(migrateMachines({ machineList: [pc] }), null);
    // The old text and the old paired list together.
    const both = migrateMachines({ machines: "pc=https://pc.example.ts.net:7443", pairedMachines: [{ name: "pc", url: "https://pc.example.ts.net:7443", device: "d1" }] });
    assert.deepEqual(machineList(both), [{ ...pc, device: "d1" }]);
  });
});

describe("a paired machine's socket", () => {
  const until = async (check, ms = 20_000) => {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  it("offers the token as a subprotocol, asked before each try, and requests made meanwhile wait for it", async () => {
    const hub = await fakeHub(() => ({ ok: "pong" }));
    let asked = 0;
    const s = hubSocket(hub.url, {
      name: "pc",
      protocols: async () => {
        asked++;
        await new Promise((r) => setTimeout(r, 20));
        return ["observatory", "bearer.tok123"];
      },
    });
    assert.equal(await s.invoke("ping"), "pong");
    assert.deepEqual(hub.seen.protocols, ["observatory, bearer.tok123"]);
    hub.dropAll();
    await until(() => hub.seen.protocols.length === 2);
    assert.equal(asked, 2);
    s.close();
    await hub.close();
  });

  it("without a token it offers none, and hears the close's code", async () => {
    const hub = await fakeHub(() => ({ ok: "pong" }));
    const codes = [];
    const ups = [];
    const s = hubSocket(hub.url, { name: "pc", eager: true, protocols: async () => undefined, onClose: (c) => codes.push(c), onUp: (u) => ups.push(u) });
    assert.equal(await s.invoke("ping"), "pong");
    assert.deepEqual(hub.seen.protocols, [null]);
    hub.closeAll(4401);
    await until(() => codes.length > 0);
    assert.equal(codes[0], 4401);
    await until(() => ups.length >= 2);
    assert.deepEqual(ups.slice(0, 2), [true, false]);
    s.close();
    await hub.close();
  });
});
