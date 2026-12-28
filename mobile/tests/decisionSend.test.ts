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
import { clearTaps, sentOf, setTaps, tapsOf } from "@/nebula/cardPicks";
import { laterOf, sendNow, undoLater, UNDO_MS, UNDO_READER_MS } from "@/nebula/laterSend";
import { askedCard, chipPick, holdPicks, noteKey, pickedOn, sendCard, sendSoon, swipeSend, takePicks, tapOption, undoSoon } from "@/nebula/decisionSend";
import { mainOf } from "@/nebula/decisionView";
import { setScreenReader, setSpeaker } from "@/nebula/toast";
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

describe("a card whose latest reply asks nothing, with a question an earlier one left open", () => {
  const LATEST = "**The tests pass**\n\n**🟠 Keep open: waiting on you**";
  const FIRST = "**Two ways to go**\n\n**Needs you**\n1. Which route?  A old · B new (recommended)\n\n**🟠 Keep open: waiting on you**";
  const log = () => [said(2, "go", "you"), said(3, FIRST, "claude"), said(4, "and the tests?", "you"), said(5, LATEST, "claude")];
  const open = (): Decision => ({ ...decision(), id: `pc/${a.id}:5`, w: waitingFrom(a, log())! }) as Decision;

  it("asks that question, and the answer says which reply it's to", async () => {
    const m = machines("pc");
    await m.up("pc", [thread("carried")]);
    m.transcript("carried", log());
    const d = open();
    expect(d.w.card!.asks).toHaveLength(0);
    const { card, carried } = askedCard(d);
    expect([carried, card.asks.map((q) => [q.n, q.text, q.options.length])]).toEqual([true, [[1, "Which route?", 2]]]);
    // Its own pick still answers it in one go.
    expect(swipeSend(d, {})?.label).toBe("Send ★ 1 B");
    setTaps(d.key, 5, { 1: "A" });
    expect(sendCard(d)).toBe(true);
    expect(sentOf(d.key)?.picks).toEqual({ 1: "A" });
    expect(state()[0][0]).toMatch(/^About your reply that starts ".+": 1 A$/);
    await m.answer("pc");
    expect(m.typed("pc").join("")).toContain(": 1 A");
  });

  it("takes a typed answer as a pick on that question here, against its own reply", async () => {
    const m = machines("pc");
    await m.up("pc", [thread("carried-3")]);
    const first = "**The old store**\n\n**Needs you**\n1. Delete the old database?  A yes, delete · B keep\n\n**🟠 Keep open: waiting on you**";
    const second = "**The new button**\n\n**Needs you**\n1. Rename the button?  A to Save · B leave it\n\n**🟠 Keep open: waiting on you**";
    const l = [said(1, "go", "you"), said(2, first, "claude"), said(3, "and the button?", "you"), said(4, second, "claude"), said(5, "and the tests?", "you"), said(6, LATEST, "claude")];
    m.transcript("carried-3", l);
    const d = { ...decision(), id: `pc/${a.id}:6`, w: waitingFrom(a, l)! } as Decision;
    expect(askedCard(d).card.asks.map((q) => q.text)).toEqual(["Rename the button?", "Delete the old database?"]);
    setDraft(noteKey(d), "2 B");
    expect(sendCard(d)).toBe(true);
    expect(state()[0][0]).toBe('About your reply that starts "The old store": 1 B');
    expect(sentOf(d.key)?.picks).toEqual({ 2: "B" });
    // Where each has a pick of its own, what's typed is still what goes.
    const own = l.map((e) => ({ ...e, text: e.text.replace("A yes, delete", "A yes (recommended)").replace("A to Save", "A yes (recommended)") }));
    const e = { ...d, id: `pc/${a.id}:6b`, w: waitingFrom(a, own)! } as Decision;
    expect(swipeSend({ ...e, w: { ...e.w, n: 60 } }, {})?.label).toBe("Send ★ 1 A · 2 A");
    setDraft(noteKey(e), "2 B");
    expect(swipeSend({ ...e, w: { ...e.w, n: 60 } }, {})?.label).toBe("Send 2 B");
    expect(pickedOn(e, {}, "2 B").picks).toEqual({ 2: "B" });
    setDraft(noteKey(e), "");
  });

  it("sends the latest of a tap and what's typed, and never drops one unseen", async () => {
    const m = machines("pc");
    await m.up("pc", [thread("carried-4")]);
    const ask = (h: string, q: string) => `**${h}**\n\n**Needs you**\n1. ${q}  A yes (recommended) · B no\n\n**🟠 Keep open: waiting on you**`;
    const l = [said(1, "go", "you"), said(2, ask("The old store", "Delete the old database?"), "claude"), said(3, "and the button?", "you"), said(4, ask("The new button", "Rename the button?"), "claude"), said(5, "and the tests?", "you"), said(6, LATEST, "claude")];
    m.transcript("carried-4", l);
    const d = { ...decision(), id: `pc/${a.id}:6`, w: waitingFrom(a, l)! } as Decision;
    // The reply's picks taken, or an option tapped, then another typed: what's typed.
    takePicks(d, {}, { 1: "A" });
    chipPick(d, 2, "A", false);
    setDraft(noteKey(d), "1 B, 2 B, keep the data");
    expect(pickedOn(d, tapsOf(d.key)!.picks, "1 B, 2 B, keep the data")).toEqual({ picks: { 1: "B", 2: "B" }, rest: "keep the data" });
    // Then tapped: that, and the note no longer says otherwise. The rest of it stays.
    chipPick(d, 2, "A", false);
    expect([draftOf(noteKey(d)), tapsOf(d.key)?.picks]).toEqual(["1 B, keep the data", { 1: "A", 2: "A" }]);
    // The same option as typed, tapped, takes it back.
    chipPick(d, 1, "B", false);
    expect([draftOf(noteKey(d)), tapsOf(d.key)?.picks]).toEqual(["keep the data", { 2: "A" }]);
    setDraft(noteKey(d), "1 B, keep the data");
    expect(swipeSend(d, tapsOf(d.key)!.picks)?.label).toBe("Send 1 B · 2 A + note");
    expect(sendCard(d)).toBe(true);
    expect(state()[0][0].split("\n").sort()).toEqual(["", 'About your reply that starts "The new button": 1 B', 'About your reply that starts "The old store": 1 A', "keep the data"].sort());
  });

  it("puts the pick back when it didn't go and you take Edit", async () => {
    const m = machines("pc");
    await m.up("pc", [thread("carried-2")]);
    m.transcript("carried-2", [...log(), said(6, "more", "claude")]);
    const d = open();
    setTaps(d.key, 5, { 1: "A" });
    sendCard(d);
    await m.answer("pc");
    expect(state()[0][1]).toBe("failed");
    editBack(outboxOf("pc", a.id)[0].id);
    expect(tapsOf(d.key)).toEqual({ n: 5, picks: { 1: "A" } });
  });
});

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

// A one-decision card with lettered options, the reply's pick B.
const ONE = "**Which route**\n\n**Needs you**\n1. Which route?  A the old one · B the new one (recommended)\n\n**🟠 Keep open: waiting on you**";
const chipCard = (): Decision => {
  const w = waitingFrom(a, [said(2, "go", "you"), said(3, ONE, "claude")])!;
  return { hostId: "pc", hostName: "pc", key: `pc/${a.id}`, agent: a, project: null, id: `pc/${a.id}:3`, w } as unknown as Decision;
};

describe("a tap on an option while an answer is held (round 3)", () => {
  afterEach(() => {
    undoLater(chipCard().id);
    clearTaps(chipCard().key);
    setDraft(noteKey(chipCard()), "");
    setScreenReader(false);
    setSpeaker(null);
    vi.useRealTimers();
  });

  it("on a one-decision card, Undo of a chip's answer puts back what was picked before the tap, so the button doesn't then send at once", () => {
    machines("pc");
    thread("chip-1");
    const d = chipCard();
    expect(d.w.card!.asks[0].options).toHaveLength(2);
    expect(chipPick(d, 1, "A", true)).toBe(true);
    expect(laterOf(d.id)?.label).toBe("1 A");
    undoSoon(d);
    expect(tapsOf(d.key)).toBeNull();
    // Back to "Send ★ 1 B" (held with Undo), not "Send 1 A" (at once).
    expect(mainOf(d.w.card!, {}, false)?.kind).toBe("hold");
    // A held, then B: B is held; Undo goes back to nothing picked.
    expect(chipPick(d, 1, "A", true)).toBe(true);
    expect(chipPick(d, 1, "B", true)).toBe(true);
    expect(laterOf(d.id)?.label).toBe("1 B");
    undoSoon(d);
    expect(tapsOf(d.key)).toBeNull();
    // A held, then A again: taken back, nothing held.
    expect(chipPick(d, 1, "A", true)).toBe(true);
    expect(chipPick(d, 1, "A", true)).toBe(false);
    expect(laterOf(d.id)).toBeNull();
    expect(tapsOf(d.key)).toBeNull();
  });

  it("on a one-decision card with A picked, B held then B again takes it back to A (final review)", () => {
    machines("pc");
    thread("chip-2");
    const d = chipCard();
    setTaps(d.key, 3, { 1: "A" });
    expect(chipPick(d, 1, "B", true)).toBe(true);
    expect(laterOf(d.id)?.label).toBe("1 B");
    expect(chipPick(d, 1, "B", true)).toBe(false);
    expect(laterOf(d.id)).toBeNull();
    expect(tapsOf(d.key)).toEqual({ n: 3, picks: { 1: "A" } });
  });

  it("in the reader, a tap while its picks are held stops them going, and the card shows the tap", () => {
    vi.useFakeTimers();
    machines("pc");
    thread("reader-1");
    const d = chipCard();
    const send = vi.fn();
    const at = { id: d.id, hostId: "pc", agent: a, n: 3 };
    expect(holdPicks(at, { 1: "B" }, send, "reader", true)).toBe(true);
    tapOption(at.id, d.key, 3, 1, "A");
    expect(laterOf(at.id)).toBeNull();
    expect(tapsOf(d.key)).toEqual({ n: 3, picks: { 1: "A" } });
    vi.advanceTimersByTime(UNDO_MS * 2);
    expect(send).not.toHaveBeenCalled();
  });

  it("says so to VoiceOver, and waits longer while a screen reader is on", () => {
    machines("pc");
    thread("voice-1");
    const d = chipCard();
    const said = vi.fn();
    setSpeaker(said);
    setScreenReader(true);
    const t0 = Date.now();
    expect(sendSoon(d, { 1: "B" }, "button", true)).toBe(true);
    expect(laterOf(d.id)!.at - t0).toBeGreaterThanOrEqual(UNDO_READER_MS);
    expect(said).toHaveBeenCalledWith("Sending 1 B in 10 seconds. Undo is on the card.");
    undoLater(d.id);
    setScreenReader(false);
    expect(sendSoon(d, { 1: "B" }, "button", true)).toBe(true);
    expect(laterOf(d.id)!.at - Date.now()).toBeLessThanOrEqual(UNDO_MS);
    expect(said).toHaveBeenCalledTimes(1);
  });

  it("says when a note goes with the held picks", () => {
    machines("pc");
    thread("note-1");
    const d = chipCard();
    const said = vi.fn();
    setSpeaker(said);
    setScreenReader(true);
    setDraft(noteKey(d), "keep the old route a week");
    expect(swipeSend(d, {})?.label).toBe("Send ★ 1 B + note");
    expect(sendSoon(d, { 1: "B" }, "button", true)).toBe(true);
    expect(laterOf(d.id)?.label).toBe("1 B + note");
    expect(said.mock.calls[0][0]).toBe("Sending 1 B and your note in 10 seconds. Undo is on the card.");
  });
});
