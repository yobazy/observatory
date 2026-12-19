import { describe, expect, it } from "vitest";
import { machineBlocks } from "@/nebula/machineBlocks";

const at = (hostId: string, online = true) => ({ hostId, hostName: hostId, online });
const row = (hostId: string, name: string) => ({ hostId, name });

describe("a project's threads, machine by machine", () => {
  it("each machine's lead and threads sit together, in the project's order of machines and the threads' own order", () => {
    const rows = [row("pc", "a"), row("mac", "b"), row("pc", "c"), row("mac", "d")];
    const blocks = machineBlocks([at("pc"), at("mac", false)], rows, [row("mac", "lead m"), row("pc", "lead p")]);
    expect(blocks.map((b) => [b.machine?.name, b.machine?.online, b.leads.map((l) => l.name), b.rows.map((r) => r.name)])).toEqual([
      ["pc", true, ["lead p"], ["a", "c"]],
      ["mac", false, ["lead m"], ["b", "d"]],
    ]);
  });

  it("a machine with nothing to list has no block, and a project on one machine no machine's name", () => {
    expect(machineBlocks([at("pc"), at("mac")], [row("mac", "b")], []).map((b) => b.machine?.name)).toEqual(["mac"]);
    // Two checkouts on one machine are still one machine.
    expect(machineBlocks([at("pc"), at("pc")], [row("pc", "a")], [])).toEqual([{ machine: null, leads: [], rows: [row("pc", "a")] }]);
    expect(machineBlocks([at("pc"), at("mac")], [], [])).toEqual([{ machine: null, leads: [], rows: [] }]);
  });
});
