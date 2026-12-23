import { describe, expect, it } from "vitest";
import { homeLine, homeOf } from "@/nebula/assistantHome";

const status = (over = {}) => ({ on: false, kept: false, agentId: null, why: null, home: null, ...over });
const pc = { id: "1", name: "pc" };
const mac = { id: "2", name: "MacBook" };

describe("where the assistant lives, in Settings", () => {
  it("is the machine that has it on, else the one the others name while it's away", () => {
    expect(homeOf([pc, mac], { 1: status({ on: true }), 2: status() }, () => true)).toBe(pc);
    expect(homeOf([pc, mac], { 1: undefined, 2: status({ home: "PC" }) }, (id) => id === "2")).toBe(pc);
    // pc is here and says it's off: what the Mac remembers is old.
    expect(homeOf([pc, mac], { 1: status(), 2: status({ home: "pc" }) }, () => true)).toBeNull();
    expect(homeOf([pc, mac], { 1: undefined, 2: status() }, (id) => id === "2")).toBeNull();
  });

  it("says how it's doing, never that it's answering when it isn't", () => {
    const line = (thread: string | null, up = true, why: string | null = null) => homeLine({ name: "pc", up, thread: thread ? { status: thread as never, model: "sonnet" } : null, status: status({ on: true, why }) });
    expect(line("finished")).toEqual({ text: "Ready · Sonnet", bad: false });
    expect(line("running")).toEqual({ text: "Answering a question · Sonnet", bad: false });
    expect(line("terminated")).toEqual({ text: "Stopped", bad: true });
    expect(line("finished", false)).toEqual({ text: "pc can't be reached, so it can't answer", bad: true });
    expect(line(null)).toEqual({ text: "Starting", bad: false });
    expect(line(null, true, "Claude isn't signed in")).toEqual({ text: "Claude isn't signed in", bad: true });
  });
});
