import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropLater, laterOf, sendAllNow, sendLater, sendNow, undoLater, UNDO_MS } from "@/nebula/laterSend";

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

  it("the app going to the background sends everything held at once, each once, and nothing undone", () => {
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    sendLater("pc/a:4", "1 B", a);
    sendLater("mac/a:4", "1 A", b);
    sendLater("mac/b:2", "2 A", c);
    undoLater("mac/b:2");
    sendAllNow();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(laterOf("pc/a:4")).toBeNull();
    vi.advanceTimersByTime(UNDO_MS * 2);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).not.toHaveBeenCalled();
  });
});
