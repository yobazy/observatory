import { describe, expect, it } from "vitest";
import { enqueue, noteTranscript, outboxOf, replyDeliver, resetOutbox, restoreUnsent, retry, unsentItems } from "@/nebula/outbox";
import { outWords } from "@/nebula/outWords";
import { agent } from "./fixtures";
import { machines, said, settle } from "./hostSim";

const a1 = agent("agent-1", "w1");
const asking = { ...a1, status: "needs_feedback" as const };
const send = (text: string) => replyDeliver("pc", a1)(text, { after: -1 });
const out = () => outboxOf("pc", "agent-1");

describe("a message to a thread that has stopped to ask", () => {
  it("sent while its machine was away, it isn't typed into the prompt it comes back to, and goes once that's answered", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.drop("pc");
    await settle();
    send("also add tests");
    await m.back("pc", [asking]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    expect(outWords(out()[0])).toBe("Goes once you've answered it");
    m.world("pc", [{ ...a1, status: "running" }]);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "also add tests"],
      ["agent-1", "\r"],
    ]);
  });
});

describe("messages that hadn't gone when the app closed", () => {
  it("come back as Not sent and are typed only on Retry", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.drop("pc");
    await settle();
    send("deploy when green");
    enqueue("pc", { ...a1, status: "running" }, "then lint", { policy: "turn" });
    const kept = JSON.parse(JSON.stringify(unsentItems()));
    resetOutbox();
    restoreUnsent(kept);
    await m.back("pc", [a1]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    expect(out().map((i) => [i.text, i.state, i.error])).toEqual([
      ["deploy when green", "failed", "The app closed before it went."],
      ["then lint", "failed", "The app closed before it went."],
    ]);
    retry(out()[0].id);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "deploy when green"],
      ["agent-1", "\r"],
    ]);
  });

  it("one whose keys were going in says it may be there, and is settled by the thread's own copy", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    send("run the tests");
    const kept = JSON.parse(JSON.stringify(unsentItems()));
    resetOutbox();
    restoreUnsent(kept);
    expect(out()[0].error).toBe("The app closed as it went, so it may be in its terminal's input. Check, then Retry or Edit.");
    noteTranscript("pc", "agent-1", [said(3, "run the tests")]);
    expect(out()).toEqual([]);
  });
});
