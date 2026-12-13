import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACK_MS, dropLater, keeps, laterOf, onHeld, pauseAll, pausedOnes, resume, resumeAll, sendLater, sendNow, undoLater, UNDO_MS, UNDO_READER_MS } from "@/nebula/laterSend";

describe("an answer held a moment with Undo", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    undoLater("pc/a:4");
    vi.useRealTimers();
  });

  it("goes once the undo time is up, exactly once", () => {
    const go = vi.fn();
    expect(sendLater("pc/a:4", "1 B · 2 A", go, UNDO_MS, 1_000)).toBe(true);
    expect(laterOf("pc/a:4")).toEqual({ label: "1 B · 2 A", at: 1_000 + UNDO_MS });
    vi.advanceTimersByTime(UNDO_MS - 1);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(go).toHaveBeenCalledTimes(1);
    expect(laterOf("pc/a:4")).toBeNull();
    vi.advanceTimersByTime(UNDO_MS * 3);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("a second tap or swipe while it waits doesn't make a second send", () => {
    const go = vi.fn();
    const twice = vi.fn();
    sendLater("pc/a:4", "1 B", go);
    expect(sendLater("pc/a:4", "1 B", twice)).toBe(false);
    vi.advanceTimersByTime(UNDO_MS);
    expect(go).toHaveBeenCalledTimes(1);
    expect(twice).not.toHaveBeenCalled();
  });

  it("undone, it never goes; too late to undo once it went", () => {
    const go = vi.fn();
    sendLater("pc/a:4", "1 B", go);
    vi.advanceTimersByTime(UNDO_MS / 2);
    expect(undoLater("pc/a:4")).toBe(true);
    vi.advanceTimersByTime(UNDO_MS * 2);
    expect(go).not.toHaveBeenCalled();

    sendLater("pc/a:4", "1 B", go);
    vi.advanceTimersByTime(UNDO_MS);
    expect(undoLater("pc/a:4")).toBe(false);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("send now goes at once and the timer doesn't send it again", () => {
    const go = vi.fn();
    sendLater("pc/a:4", "1 B", go);
    sendNow("pc/a:4");
    expect(go).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(UNDO_MS);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("each decision waits on its own", () => {
    const a = vi.fn();
    const b = vi.fn();
    sendLater("pc/a:4", "1 B", a);
    sendLater("mac/a:4", "1 A", b);
    undoLater("pc/a:4");
    vi.advanceTimersByTime(UNDO_MS);
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("Undo runs what puts the card back, once; going or being let go doesn't", () => {
    const go = vi.fn();
    const undone = vi.fn();
    sendLater("pc/a:4", "1 B", go, UNDO_MS, 0, undone);
    undoLater("pc/a:4");
    undoLater("pc/a:4");
    expect(undone).toHaveBeenCalledTimes(1);
    sendLater("pc/a:4", "1 B", go, UNDO_MS, 0, undone);
    vi.advanceTimersByTime(UNDO_MS);
    sendLater("mac/a:4", "1 B", go, UNDO_MS, 0, undone);
    dropLater("mac/a:4");
    vi.advanceTimersByTime(UNDO_MS);
    expect(undone).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("the app going to the background pauses what's held; back, it counts down again with at least BACK_MS left, each once, nothing undone", () => {
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    const t0 = Date.now();
    sendLater("pc/a:4", "1 B", a, UNDO_MS, t0, undefined, { key: "pc/a", n: 4, picks: { 1: "B" } });
    vi.advanceTimersByTime(UNDO_MS - 500);
    sendLater("mac/a:4", "1 A", b, UNDO_MS, Date.now());
    sendLater("mac/b:2", "2 A", c);
    undoLater("mac/b:2");
    pauseAll();
    // Away for a minute: nothing goes, and what's held is kept for its card.
    vi.advanceTimersByTime(60_000);
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
    expect(keeps()).toEqual([{ id: "pc/a:4", key: "pc/a", n: 4, picks: { 1: "B" } }]);
    resumeAll();
    // a had 500 ms left: it gets BACK_MS; b keeps its whole 4 s.
    expect(laterOf("pc/a:4")!.at - Date.now()).toBe(BACK_MS);
    vi.advanceTimersByTime(BACK_MS - 1);
    expect(a).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    vi.advanceTimersByTime(UNDO_MS);
    expect(b).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(UNDO_MS * 2);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).not.toHaveBeenCalled();
    expect(keeps()).toEqual([]);
  });

  it("paused, its row is told and has the time it had left, not a bar run out; each resumes on its own, longer with a screen reader (final review)", () => {
    const a = vi.fn();
    const b = vi.fn();
    sendLater("pc/a:4", "1 B", a, UNDO_MS, Date.now(), undefined, { key: "pc/a", n: 4, picks: { 1: "B" } });
    sendLater("mac/q:2", "1 A", b, UNDO_MS, Date.now());
    vi.advanceTimersByTime(UNDO_MS - 1_000);
    const told = vi.fn();
    const off = onHeld(told);
    pauseAll();
    off();
    expect(told).toHaveBeenCalled();
    expect(laterOf("pc/a:4")).toEqual({ label: "1 B", at: Date.now() + 1_000, paused: true });
    expect(pausedOnes()).toEqual([{ id: "pc/a:4", keep: { id: "pc/a:4", key: "pc/a", n: 4, picks: { 1: "B" } } }, { id: "mac/q:2", keep: undefined }]);
    vi.advanceTimersByTime(60_000);
    // Only pc's card is back: it alone counts down, with a screen reader's time.
    expect(resume("pc/a:4", Date.now(), UNDO_READER_MS)).toBe(UNDO_READER_MS);
    expect(laterOf("pc/a:4")).toEqual({ label: "1 B", at: Date.now() + UNDO_READER_MS });
    expect(resume("pc/a:4")).toBeNull();
    vi.advanceTimersByTime(UNDO_READER_MS);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    expect(laterOf("mac/q:2")?.paused).toBe(true);
    undoLater("mac/q:2");
  });

  it("Undo still works while paused, and a paused answer isn't resumed after it", () => {
    const go = vi.fn();
    sendLater("pc/p:1", "1 A", go);
    pauseAll();
    expect(undoLater("pc/p:1")).toBe(true);
    resumeAll();
    vi.advanceTimersByTime(UNDO_MS * 2);
    expect(go).not.toHaveBeenCalled();
  });
});
