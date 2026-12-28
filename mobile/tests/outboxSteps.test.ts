import { describe, expect, it } from "vitest";
import { cancel, canCancel, outboxOf, enqueue, replyDeliver, retry, sendingTo, STUCK_MS, type OutItem } from "@/nebula/outbox";
import { draftOf, setDraft } from "@/nebula/drafts";
import { keepMover } from "@/nebula/appSaid";
import { sendPicks, sentOf, tapsOf } from "@/nebula/cardPicks";
import { outWords } from "@/nebula/outWords";
import { readCard } from "@shared/nebula/replycard";
import { agent } from "./fixtures";
import { machines, said, settle } from "./hostSim";

// The live bug of 2026-12-12: a card answered from the Decisions tab to a
// machine on an older Observatory said "Sending 1 A…" and never became Sent
// or Not sent. Every step of a send now has a time limit and says which step
// it's on, a check that can't be read on an older server is skipped, and a
// stuck one can be cancelled (before a key went) or retried.
const a1 = agent("agent-1", "w1");
const CARD = "**Two ways to go**\n\n**Needs you**\n1. Which route? A) old B) new\n\n**🟠 Keep open: waiting on you**";
const card = readCard(CARD);
const state = (host = "mac") => outboxOf(host, "agent-1").map((i) => [i.text, i.state, i.step]);
const only = (host = "mac"): OutItem => outboxOf(host, "agent-1")[0];
const answerCard = (host = "mac", note = "") => sendPicks(host, a1, { n: 3, card }, { 1: "A" }, note, replyDeliver(host, a1));

describe("a send that its machine doesn't answer", () => {
  it("a card's check the machine never answers is Not sent after its time, naming the step, with nothing typed; Retry then sends it once", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", [said(2, "which route?"), said(3, CARD, "claude")]);
    m.hold("thread_transcript");
    const it = answerCard();
    await m.answer("mac");
    expect(state()).toEqual([["1 A", "sending", "check"]]);
    await m.pass(19_000);
    expect(state()).toEqual([["1 A", "sending", "check"]]);
    await m.pass(2_000);
    expect(state()).toEqual([["1 A", "failed", null]]);
    expect(only().error).toBe("mac didn't answer while checking the card.");
    expect(m.typed("mac")).toEqual([]);
    m.release("thread_transcript");
    retry(it.id);
    await m.answer("mac");
    expect(m.typed("mac")).toEqual([
      ["agent-1", "1 A"],
      ["agent-1", "\r"],
    ]);
    expect(state()).toEqual([["1 A", "sent", null]]);
  });

  it("an older server that doesn't have the check's command answers 'not available': the check is skipped and the answer goes", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.refuse("thread_transcript", "thread_transcript is not available on the web yet.");
    answerCard();
    await m.answer("mac");
    expect(m.typed("mac")).toEqual([
      ["agent-1", "1 A"],
      ["agent-1", "\r"],
    ]);
    expect(state()).toEqual([["1 A", "sent", null]]);
  });

  it("the check reads the thread only from the card on, not its whole transcript", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", [said(2, "which route?"), said(3, CARD, "claude")]);
    answerCard();
    await m.answer("mac");
    expect(m.asked("mac", "thread_transcript").map((x) => x.args.from)).toEqual([3]);
    expect(state()).toEqual([["1 A", "sent", null]]);
  });

  it("the connection dropping while the card is checked never lets it through unchecked: it waits for the machine and checks again", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", [said(3, CARD, "claude"), said(4, "more", "claude")]);
    m.hold("thread_transcript");
    answerCard();
    await m.answer("mac");
    m.drop("mac");
    await settle();
    expect(state()).toEqual([["1 A", "sending", "offline"]]);
    m.release("thread_transcript");
    await m.back("mac", [a1]);
    await m.answer("mac");
    // Read again once back: it said more, so nothing went.
    expect(m.typed("mac")).toEqual([]);
    expect(state()).toEqual([["1 A", "failed", null]]);
  });

  it("words its machine never acknowledges are Not sent after their time, saying they may be in its input, and aren't typed again by themselves; Enter never goes", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.hold("send_input:run the tests");
    replyDeliver("mac", a1)("run the tests", {});
    await m.answer("mac");
    expect(state()).toEqual([["run the tests", "sending", "type"]]);
    await m.pass(16_000);
    expect(state()).toEqual([["run the tests", "failed", null]]);
    expect(only().error).toMatch(/^mac didn't answer as it was typed, so it may be in its terminal's input\./);
    await m.pass(30_000);
    await m.answer("mac");
    expect(m.typed("mac")).toEqual([]);
    expect(m.asked("mac", "send_input").map((x) => x.args.data)).toEqual(["run the tests"]);
  });

  it("an Enter its machine never acknowledges is Not sent naming that step; Retry sends only Enter", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.hold("send_input:\r");
    const it = replyDeliver("mac", a1)("ship it", {});
    await m.answer("mac");
    expect(state()).toEqual([["ship it", "sending", "enter"]]);
    await m.pass(16_000);
    expect(state()).toEqual([["ship it", "failed", null]]);
    expect(only().error).toMatch(/^mac didn't answer as Enter went/);
    m.release("send_input:\r");
    retry(it.id);
    await m.answer("mac");
    expect(m.typed("mac").map(([, d]) => d)).toEqual(["ship it", "\r", "\r"]);
    expect(state()).toEqual([["ship it", "sent", null]]);
  });

  it("each step says itself: checking, starting it, waiting for the machine", async () => {
    const m = machines("mac");
    const asleep = { ...a1, alive: false };
    await m.up("mac", [asleep]);
    m.transcript("agent-1", [said(3, CARD, "claude")]);
    m.hold("thread_transcript");
    sendPicks("mac", asleep, { n: 3, card }, { 1: "A" }, "", replyDeliver("mac", asleep));
    await m.answer("mac");
    expect(outWords(only(), "mac")).toBe("Sending… · checking");
    m.release("thread_transcript");
    await m.answer("mac");
    expect(outWords(only(), "mac")).toBe("Sending… · starting it");
    m.drop("mac");
    await settle();
    expect(outWords(only(), "mac")).toBe("Sending… · waiting for mac");
  });
});

describe("Cancel and Retry on a send that's stuck", () => {
  it("before anything was typed, Cancel pulls a card's answer back unsent: the note in the box, the pick on the card, nothing typed even when the check answers late", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", [said(3, CARD, "claude")]);
    m.hold("thread_transcript");
    const it = answerCard("mac", "the old one is fine");
    setDraft("mac/agent-1", "");
    await m.answer("mac");
    await m.pass(STUCK_MS);
    expect(canCancel(only())).toBe(true);
    cancel(it.id);
    expect(outboxOf("mac", "agent-1")).toEqual([]);
    expect(draftOf("mac/agent-1")).toBe("the old one is fine");
    expect(tapsOf("mac/agent-1")).toEqual({ n: 3, picks: { 1: "A" } });
    expect(sentOf("mac/agent-1")).toBeNull();
    m.release("thread_transcript");
    await m.answer("mac");
    await m.pass(30_000);
    expect(m.typed("mac")).toEqual([]);
  });

  it("once its words went in, there's no Cancel: it can't be taken back", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.hold("send_input:\r");
    const it = replyDeliver("mac", a1)("ship it", {});
    await m.answer("mac");
    expect(only().typed).toBe(true);
    expect(canCancel(only())).toBe(false);
    cancel(it.id);
    expect(state()).toEqual([["ship it", "sending", "enter"]]);
  });

  it("Retry on a stuck check starts it again, and the first check answering late doesn't send it twice", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", [said(3, CARD, "claude")]);
    m.hold("thread_transcript");
    const it = answerCard();
    await m.answer("mac");
    await m.pass(STUCK_MS);
    retry(it.id);
    await settle();
    expect(m.asked("mac", "thread_transcript")).toHaveLength(2);
    m.release("thread_transcript");
    await m.answer("mac");
    await m.pass(5_000);
    expect(m.typed("mac")).toEqual([
      ["agent-1", "1 A"],
      ["agent-1", "\r"],
    ]);
    expect(state()).toEqual([["1 A", "sent", null]]);
  });

  it("while a message to a machine is going, the Decisions tab holds its own reads of that machine", async () => {
    const m = machines("mac", "pc");
    await m.up("mac", [a1]);
    await m.up("pc", [a1]);
    m.hold("thread_transcript");
    answerCard();
    await m.answer("mac");
    expect(sendingTo("mac")).toBe(true);
    expect(sendingTo("pc")).toBe(false);
    m.release("thread_transcript");
    await m.answer("mac");
    expect(sendingTo("mac")).toBe(false);
  });
});

describe("a message to the assistant", () => {
  it("isn't typed when the assistant stopped to ask while its serve was being told", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    keepMover({ at: { hostId: "mac", agentId: "agent-1" }, path: "/chat", world: {} as never, machines: [], waiting: null });
    enqueue("mac", a1, "open garden", { policy: "now" });
    await m.answer("mac");
    expect(state()).toEqual([["open garden", "sending", "type"]]);
    m.world("mac", [{ ...a1, status: "needs_feedback" }]);
    await m.respond("mac", "assistant_app", () => true);
    await m.answer("mac");
    expect(m.typed("mac")).toEqual([]);
    expect(state()).toEqual([["open garden", "sending", "prompt"]]);
    keepMover(null);
  });
});
