import { describe, expect, it } from "vitest";
import { cancel, enqueue, LIMIT_MS, outboxOf, replyDeliver, retry } from "@/nebula/outbox";
import { outWords } from "@/nebula/outWords";
import { agent } from "./fixtures";
import { machines, settle } from "./hostSim";

// S178: a Claude thread at its usage limit has a menu over its input box, and
// what's typed then picks from it. nebula still calls it running.
const a1 = { ...agent("agent-1", "w1"), kind: "claude" as const, status: "running" as const };
const send = (text: string) => replyDeliver("pc", a1)(text);
const only = () => outboxOf("pc", "agent-1")[0];

describe("a message to a thread at its usage-limit menu", () => {
  it("is held with why while the plan is full, not a key typed, and goes once by itself when there's room", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.limitMenu = () => ({ state: "full", until: null });
    send("2 please go on");
    await m.answer("pc");
    expect([only().state, only().step]).toEqual(["sending", "limit"]);
    expect(outWords(only())).toBe("Held · its plan's usage limit is used up");
    await m.pass(LIMIT_MS / 2);
    await m.answer("pc");
    expect(m.asked("pc", "open_limit_menu")).toHaveLength(1);
    expect(m.typed("pc")).toEqual([]);
    await m.pass(LIMIT_MS / 2 + 2_000);
    m.limitMenu = (a) => ({ state: a.look ? "none" : "open" });
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "2 please go on"], ["agent-1", "\r"]]);
    expect(only().state).toBe("sent");
  });

  it("can be taken back while it's held, and Retry asks again at once", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.limitMenu = () => ({ state: "odd", why: "another choice is marked" });
    const it = send("go on");
    await m.answer("pc");
    expect(outWords(only())).toBe("Held · it needs the user: another choice is marked");
    retry(it.id);
    await settle();
    await m.answer("pc");
    expect(m.asked("pc", "open_limit_menu")).toHaveLength(2);
    cancel(it.id);
    expect(outboxOf("pc", "agent-1")).toEqual([]);
    expect(m.typed("pc")).toEqual([]);
  });

  it("gets no Enter when the menu comes up under what was typed", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.limitMenu = (a) => (a.look ? { state: "full", until: null } : { state: "none" });
    send("go on");
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "go on"]]);
    expect(only().state).toBe("failed");
  });

  it("sent for the end of its turn, goes to its machine at once: a limit ended the turn, though nebula has it running", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.says("pc", "observatory://health", { agent: "agent-1", context: null, compactions: [], continue: null, noCompact: false, noContinue: false, limit: { at: 1, text: "limit", full: true, until: null, menu: true, odd: null } });
    await settle();
    m.limitMenu = () => ({ state: "full", until: null });
    enqueue("pc", a1, "go on", { policy: "turn" });
    await m.answer("pc");
    expect(only().step).toBe("limit");
    expect(m.typed("pc")).toEqual([]);
  });

  it("gets no Enter on Retry either while the menu is up, and gets it once it's closed", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.limitMenu = (a) => (a.look ? { state: "odd", why: "another choice is marked" } : { state: "none" });
    const it = send("go on");
    await m.answer("pc");
    retry(it.id);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "go on"]]);
    expect(only().state).toBe("failed");
    m.limitMenu = () => ({ state: "none" });
    retry(it.id);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "go on"], ["agent-1", "\r"]]);
    expect(only().state).toBe("sent");
  });

  it("isn't called sent when the connection dropped before its Enter: that goes when it's back", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    send("steer this");
    // The first look and the words are answered; the look before Enter isn't.
    m.limitMenu = () => (m.hold("open_limit_menu"), { state: "none" });
    await m.answer("pc");
    m.drop("pc");
    await settle();
    m.release("open_limit_menu");
    m.limitMenu = () => ({ state: "none" });
    expect(only().state).toBe("sending");
    expect(m.typed("pc")).toEqual([["agent-1", "steer this"]]);
    await m.back("pc", [a1]);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "steer this"], ["agent-1", "\r"]]);
    expect(only().state).toBe("sent");
  });

  it("never presses Enter at a permission prompt that came up at the limit, back after a drop or on Retry", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const asking = { ...a1, status: "needs_feedback" as const };
    m.says("pc", "observatory://health", { agent: "agent-1", context: null, compactions: [], continue: null, noCompact: false, noContinue: false, limit: { at: 1, text: "limit", full: false, until: null, menu: false, odd: null } });
    await settle();
    // Enter is lost with the connection.
    m.hold("send_input:\r");
    send("go on");
    await m.answer("pc");
    m.drop("pc");
    await settle();
    m.release("send_input:\r");
    await m.back("pc", [asking]);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "go on"]]);
  });

  it("typed, then met by a permission prompt before its Enter, fails with why, and again on Retry", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.limitMenu = (a) => {
      if (a.look) m.world("pc", [{ ...a1, status: "needs_feedback" }]);
      return { state: "none" };
    };
    const it = send("go on");
    await m.answer("pc");
    expect(only().error).toMatch(/is asking you something\. Enter wasn't pressed/);
    retry(it.id);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "go on"]]);
  });
});
