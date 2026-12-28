import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ AppState: { addEventListener() {} } }));

import { goingNow, replyDeliver } from "@/nebula/outbox";
import { settled } from "@/nebula/outboxAway";
import { agent } from "./fixtures";
import { machines, settle } from "./hostSim";

const a1 = agent("agent-1", "w1");

describe("the phone put away with a reply still going", () => {
  it("waits for its Enter, and for nothing once it's in", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    expect(settled()).toBeNull();
    replyDeliver("pc", a1)("run the tests", { after: -1 });
    const wait = settled();
    expect(wait).not.toBeNull();
    await m.answer("pc");
    await wait;
    expect(m.typed("pc").at(-1)).toEqual(["agent-1", "\r"]);
    expect(goingNow()).toBe(false);
  });
  it("doesn't wait for a machine that's out of reach", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.drop("pc");
    await settle();
    replyDeliver("pc", a1)("later", { after: -1 });
    expect(settled()).toBeNull();
  });
});
