import { describe, expect, it } from "vitest";
import { editBack, enqueue, markOf, noteTranscript, outboxOf, replyDeliver, retry, sendFromBox } from "@/nebula/outbox";
import { draftOf, setDraft } from "@/nebula/drafts";
import { pressedSend } from "@shared/nebula/ownWords";
import { sendPicks, tapsOf } from "@/nebula/cardPicks";
import { readCard } from "@shared/nebula/replycard";
import { agent } from "./fixtures";
import { machines, said, settle } from "./hostSim";

// S84: what you send a thread is taken at the tap and is the outbox's from
// then on, through the real connection to a fake machine.
const a1 = agent("agent-1", "w1");
const send = (text: string, after = -1) => replyDeliver("pc", a1)(text, { after });
const state = () => outboxOf("pc", "agent-1").map((i) => [i.text, i.state, i.step]);

describe("a message sent from the phone", () => {
  it("what goes is what was in the box at the tap: the box clears at once, a second tap finds it empty, and typing on changes nothing", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    setDraft("pc/agent-1", "run the tests  ");
    const it = sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    // In the same moment: the box is empty and the message is in the thread.
    expect(draftOf("pc/agent-1")).toBe("");
    expect(state()).toEqual([["run the tests", "sending", "type"]]);
    expect(sendFromBox("pc", "agent-1", replyDeliver("pc", a1))).toBeNull();
    setDraft("pc/agent-1", "and then lint");
    await m.answer("pc");
    expect(it?.text).toBe("run the tests");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "run the tests"],
      ["agent-1", "\r"],
    ]);
    expect(state()).toEqual([["run the tests", "sent", null]]);
    expect(draftOf("pc/agent-1")).toBe("and then lint");
  });

  it("what you wrote to the assistant is told to its machine before it's typed there, and an older server only means it isn't", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const words = "Tell storefront's lead to ship it";
    pressedSend("agent-1", words);
    send(words);
    await settle();
    const told: unknown[] = [];
    await m.respond("pc", "assistant_said", (args) => {
      told.push(args.said);
      expect(m.typed("pc") ?? []).toEqual([]);
      return new Error("unknown command");
    });
    await m.answer("pc");
    expect(told).toMatchObject([{ agent: "agent-1", text: words, words: null }]);
    expect(m.typed("pc")).toEqual([
      ["agent-1", words],
      ["agent-1", "\r"],
    ]);
  });

  it("the same words tapped again before the first went are the same message, typed once", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const first = send("Go ahead");
    const again = send("Go ahead");
    expect(again.id).toBe(first.id);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "Go ahead"],
      ["agent-1", "\r"],
    ]);
  });

  it("sent while its machine is out of reach, it waits as Sending…, goes once the machine is back, exactly once, and its row says so until then", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.drop("pc");
    await settle();
    send("deploy when green");
    await settle();
    expect(state()).toEqual([["deploy when green", "sending", "offline"]]);
    expect(markOf("pc", "agent-1")).toBe("sending");
    await m.back("pc", [a1]);
    await m.answer("pc");
    m.world("pc", [{ ...a1, status: "running" }]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "deploy when green"],
      ["agent-1", "\r"],
    ]);
    expect(state()).toEqual([["deploy when green", "sent", null]]);
    expect(markOf("pc", "agent-1")).toBeNull();
  });

  it("it goes on with nothing on screen, and the thread opened again finds it Sent until the transcript's copy takes its place", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    send("check the receipt page", 4);
    // No screen reads the outbox or the transcript while it goes.
    await m.answer("pc");
    expect(state()).toEqual([["check the receipt page", "sent", null]]);
    // Back on the thread: its transcript, then with the copy.
    noteTranscript("pc", "agent-1", [said(3, "older"), said(4, "Done.", "claude")]);
    expect(state()).toEqual([["check the receipt page", "sent", null]]);
    noteTranscript("pc", "agent-1", [said(4, "Done.", "claude"), said(5, "check the  receipt\npage")]);
    expect(state()).toEqual([]);
  });

  it("each copy in the transcript settles one message, and an older one with the same words settles none", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    send("yes", 4);
    await m.answer("pc");
    send("yes", 4);
    await m.answer("pc");
    expect(state()).toEqual([
      ["yes", "sent", null],
      ["yes", "sent", null],
    ]);
    noteTranscript("pc", "agent-1", [said(2, "yes"), said(5, "yes")]);
    expect(state()).toEqual([["yes", "sent", null]]);
    noteTranscript("pc", "agent-1", [said(2, "yes"), said(5, "yes"), said(6, "ok", "claude"), said(7, "yes")]);
    expect(state()).toEqual([]);
  });

  it("when the connection drops as its Enter goes, the transcript's copy settles it on reconnect and nothing is typed again", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    send("ship it", 4);
    await m.answerOne("pc"); // the words; its Enter is in flight
    m.drop("pc");
    await settle();
    expect(state()).toEqual([["ship it", "sending", "offline"]]);
    m.transcript("agent-1", [said(5, "ship it")]);
    await m.back("pc", [{ ...a1, status: "running" }]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([["agent-1", "ship it"]]);
    expect(state()).toEqual([["ship it", "sent", null]]);
  });

  it("when Enter was lost and the thread is at rest with no copy, only Enter goes again: the words are never typed twice", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    send("ship it", 4);
    await m.answerOne("pc");
    m.drop("pc");
    await settle();
    await m.back("pc", [a1]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "ship it"],
      ["agent-1", "\r"],
    ]);
    expect(state()).toEqual([["ship it", "sent", null]]);
  });

  it("when the words themselves were in flight as it dropped, it says Not sent with why, and isn't typed again by itself; Edit puts them back", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const it = send("rename the button", 4);
    await settle();
    m.drop("pc");
    await settle();
    await m.back("pc", [a1]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    expect(state()).toEqual([["rename the button", "failed", null]]);
    expect(outboxOf("pc", "agent-1")[0].error).toMatch(/dropped as it went/);
    expect(markOf("pc", "agent-1")).toBe("failed");
    editBack(it.id);
    expect(draftOf("pc/agent-1")).toBe("rename the button");
    expect(state()).toEqual([]);
  });

  it("refused by its machine, it says Not sent; Retry sends it once", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const it = send("try again");
    await m.answer("pc", (data) => (data === "try again" ? "agent-1 has no terminal" : null));
    expect(state()).toEqual([["try again", "failed", null]]);
    expect(outboxOf("pc", "agent-1")[0].error).toBe("agent-1 has no terminal");
    retry(it.id);
    retry(it.id);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "try again"],
      ["agent-1", "\r"],
    ]);
    expect(state()).toEqual([["try again", "sent", null]]);
  });

  it("Edit after a failure puts the words back in the box, before what was typed since", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const it = send("use the blue one");
    await m.answer("pc", () => "nebula isn't answering");
    setDraft("pc/agent-1", "and make it bigger");
    editBack(it.id);
    expect(draftOf("pc/agent-1")).toBe("use the blue one\nand make it bigger");
    expect(outboxOf("pc", "agent-1")).toEqual([]);
  });

  it("a thread asleep is woken first, then typed to, and let go after", async () => {
    const m = machines("pc");
    const asleep = { ...a1, alive: false };
    await m.up("pc", [asleep]);
    replyDeliver("pc", asleep)("good morning", {});
    await m.answer("pc");
    expect(state()).toEqual([["good morning", "sending", "wake"]]);
    m.world("pc", [a1]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "good morning"],
      ["agent-1", "\r"],
    ]);
    const sent = m.unanswered("pc");
    expect(sent).toEqual([]);
    expect(state()).toEqual([["good morning", "sent", null]]);
  });

  it("a card's answer is taken at the tap; if the thread said more since, nothing goes, and Edit brings back the note and the picks", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const card = readCard("**Two ways to go**\n\n**Needs you**\n1. Which route? A) old B) new\n\n**🟠 Keep open: waiting on you**");
    setDraft("pc/agent-1", "keep the old route a week");
    m.transcript("agent-1", [said(3, "card", "claude"), said(4, "more", "claude")]);
    const it = sendPicks("pc", a1, { n: 3, card }, { 1: "B" }, draftOf("pc/agent-1"), replyDeliver("pc", a1));
    setDraft("pc/agent-1", "");
    expect(tapsOf("pc/agent-1")).toBeNull();
    expect(it.text).toBe("1 B. keep the old route a week");
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    expect(state()).toEqual([["1 B. keep the old route a week", "failed", null]]);
    editBack(it.id);
    expect(draftOf("pc/agent-1")).toBe("keep the old route a week");
    expect(tapsOf("pc/agent-1")).toEqual({ n: 3, picks: { 1: "B" } });
  });

  it("each machine keeps its own: the same thread id on two machines are two threads", async () => {
    const m = machines("pc", "mac");
    await m.up("pc", [a1]);
    await m.up("mac", [a1]);
    enqueue("mac", a1, "for the mac", { policy: "now" });
    send("for pc");
    await m.answer("pc");
    await m.answer("mac");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "for pc"],
      ["agent-1", "\r"],
    ]);
    expect(m.typed("mac")).toEqual([
      ["agent-1", "for the mac"],
      ["agent-1", "\r"],
    ]);
  });
});
