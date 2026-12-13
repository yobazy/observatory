import { describe, expect, it } from "vitest";
import { olderServer, olderWords, resetRefusals } from "@/nebula/olderServer";
import { agent } from "./fixtures";
import { machines } from "./hostSim";

// Settings › Machines says once, on its row, that a machine runs an older
// Observatory, and how to update it.
describe("a machine on an older Observatory", () => {
  it("is told by a /hello without socketProtocol; a current one says it", () => {
    resetRefusals();
    expect(olderServer("mac", { socketProtocol: undefined })).toBe(true);
    expect(olderServer("pc", { socketProtocol: "observatory" })).toBe(false);
    // Not reached yet: nothing said.
    expect(olderServer("pc", null)).toBe(false);
  });

  it("is told by a command it answers as unknown, and only by that", async () => {
    resetRefusals();
    const m = machines("mac", "pc");
    m.refuse("lead_roster", "lead_roster is not available on the web yet.");
    await m.up("mac", [agent("agent-1", "w1")]);
    await m.answer("mac");
    expect(olderServer("mac", { socketProtocol: "observatory" })).toBe(true);
    // Another refusal is a refusal, not an older server.
    expect(olderServer("pc", { socketProtocol: "observatory" })).toBe(false);
  });

  it("says what to do, in one line each", () => {
    expect(olderWords("mac")).toEqual({
      title: "mac runs an older Observatory · update it",
      how: "On mac: git pull && scripts/serve-mac.sh. Or, once its Mac app is updated, turn on Settings › Machines › This Mac › Let my phone connect there.",
    });
  });
});
