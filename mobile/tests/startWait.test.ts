import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ AppState: { addEventListener() {} } }));

import { cancelWait, TakenBack, untilThere } from "@/nebula/startWait";
import { agent } from "./fixtures";
import { machines, settle } from "./hostSim";

const a1 = agent("agent-1", "w1");

describe("a task for a machine that's out of reach", () => {
  it("goes at once to one that's there, and to one that isn't once it's back", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    await untilThere("h1", "pc");
    m.drop("pc");
    await settle();
    let gone = false;
    const wait = untilThere("h2", "pc").then(() => (gone = true));
    await settle();
    expect(gone).toBe(false);
    await m.back("pc", [a1]);
    await wait;
    expect(gone).toBe(true);
  });
  it("can be taken back while it waits, and doesn't start later", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.drop("pc");
    await settle();
    const wait = untilThere("h3", "pc");
    cancelWait("h3");
    await expect(wait).rejects.toBeInstanceOf(TakenBack);
  });
});
