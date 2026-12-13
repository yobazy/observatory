import { afterEach, describe, expect, it, vi } from "vitest";

// The Decisions list and haptics need React Native; what's tested here is
// how a card's answer goes, through the real outbox to a fake machine.
const answered = vi.fn();
vi.mock("@/nebula/decisions", () => ({ answered: (d: unknown) => answered(d) }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap() {}, press() {}, ok() {}, warn() {} } }));

import { readCard } from "@shared/nebula/replycard";
import { waitingFrom, type Decision } from "@shared/nebula/waiting";
import { editBack, outboxOf } from "@/nebula/outbox";
import { draftOf, setDraft } from "@/nebula/drafts";
import { clearTaps, setTaps, tapsOf } from "@/nebula/cardPicks";
import { laterOf, sendNow, undoLater } from "@/nebula/laterSend";
import { holdPicks, noteKey, sendCard, sendSoon, swipeSend } from "@/nebula/decisionSend";
import { agent } from "./fixtures";
import { machines, said } from "./hostSim";

const a1 = agent("agent-1", "w1");
// Each test its own thread: what this phone sent a card is kept for the run.
let a = a1;
const TEXT = "**Two ways to go**\n\n**Needs you**\n1. Which route? A) old B) new (recommended)\n\n**🟠 Keep open: waiting on you**";
const decision = (): Decision => {
  const w = waitingFrom(a, [said(2, "go", "you"), said(3, TEXT, "claude")])!;
  return { hostId: "pc", hostName: "pc", key: `pc/${a.id}`, agent: a, project: null, id: `pc/${a.id}:3`, w } as unknown as Decision;
};
const state = () => outboxOf("pc", a.id).map((i) => [i.text, i.state]);
const thread = (id: string) => {
  a = agent(id, "w1");
  return a;
};

describe("a Decisions card's answer", () => {
  afterEach(() => {
    undoLater("pc/agent-1:3");
    clearTaps("pc/agent-1");
    setDraft(noteKey(decision()), "");
  });

  it("can't be sent a second time by a swipe while the first is Sending, nor after it's Not sent", async () => {
    const m = machines("pc");
    await m.up("pc", [thread("agent-1")]);
    const d = decision();
    expect(readCard(TEXT).asks).toHaveLength(1);
    m.transcript("agent-1", [said(3, TEXT, "claude")]);
    m.hold("thread_transcript");
    setTaps(d.key, 3, { 1: "A" });
    expect(sendCard(d)).toBe(true);
    // Sending 1 A…: the taps are gone, so a swipe would fall back to the reply's pick.
    expect(tapsOf(d.key)).toBeNull();
    expect(swipeSend(d, {})).toBeNull();
    expect(sendSoon(d, { 1: "B" }, "swipe", true)).toBe(false);
    expect(laterOf(d.id)).toBeNull();
    // Not sent (it said more): still nothing new until Retry or Edit.
    m.release("thread_transcript");
    m.transcript("agent-1", [said(3, TEXT, "claude"), said(4, "more", "claude")]);
    await m.answer("pc");
    expect(state()).toEqual([["1 A", "failed"]]);
    expect(swipeSend(d, {})).toBeNull();
    expect(sendCard(d)).toBe(false);
    expect(state()).toEqual([["1 A", "failed"]]);
    expect(m.typed("pc")).toEqual([]);
  });

  it("held with Undo, it doesn't go when the card was answered some other way meanwhile", async () => {
    const m = machines("pc");
    await m.up("pc", [thread("agent-2")]);
    m.transcript("agent-2", [said(3, TEXT, "claude")]);
    const d = decision();
    expect(sendSoon(d, { 1: "B" }, "button", true)).toBe(true);
    // Sent from elsewhere (the reader's Send bar) before Undo ran out.
    expect(sendCard(d)).toBe(true);
    sendNow(d.id);
    expect(state()).toEqual([["1 B", "sending"]]);
    // The reader's hold of the same reply: its own send isn't run either.
    const send = vi.fn();
    expect(holdPicks({ id: "pc/agent-2:9", hostId: "pc", agent: a, n: 9 }, { 1: "A" }, send, "reader", true)).toBe(true);
    setTaps(d.key, 9, { 1: "A" });
    expect(sendCard({ ...d, w: { ...d.w, n: 9 } })).toBe(true);
    sendNow("pc/agent-2:9");
    expect(send).not.toHaveBeenCalled();
  });

  it("sends the note typed in the card, never what's half-typed in the thread's reply box; Edit puts the note back in the card", async () => {
    const m = machines("pc");
    await m.up("pc", [thread("held")]);
    m.transcript("held", [said(3, TEXT, "claude"), said(4, "more", "claude")]);
    const d = decision();
    setDraft("pc/held", "half a thought for the reader");
    setTaps(d.key, 3, { 1: "B" });
    expect(sendCard(d)).toBe(true);
    expect(state()).toEqual([["1 B", "sending"]]);
    expect(draftOf("pc/held")).toBe("half a thought for the reader");
    await m.answer("pc");
    editBack(outboxOf("pc", "held")[0].id);

    setDraft(noteKey(d), "keep the old route a week");
    expect(sendCard(d)).toBe(true);
    expect(outboxOf("pc", "held")[0].text).toBe("1 B. keep the old route a week");
    expect(draftOf(noteKey(d))).toBe("");
    await m.answer("pc");
    editBack(outboxOf("pc", "held")[0].id);
    expect(draftOf(noteKey(d))).toBe("keep the old route a week");
    expect(draftOf("pc/held")).toBe("half a thought for the reader");
  });

  it("Undo of a held answer puts back the picks the card had before", () => {
    machines("pc");
    thread("lead");
    const d = decision();
    expect(sendSoon(d, { 1: "B" }, "button", true)).toBe(true);
    expect(tapsOf(d.key)).toEqual({ n: 3, picks: { 1: "B" } });
    expect(undoLater(d.id)).toBe(true);
    expect(tapsOf(d.key)).toBeNull();
  });
});
