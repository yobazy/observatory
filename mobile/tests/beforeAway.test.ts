import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeOut } from "@shared/nebula/homeOut";
import { ASKED_MS, back, beforeAway, GRACE_MS, putAway } from "@/nebula/beforeAway";

describe("putting the phone away", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Home with a task held, whose start fails once the sockets have closed. */
  function held(takes: number) {
    let open = true;
    const out = new HomeOut<null>({
      start: () => new Promise((ok, no) => setTimeout(() => (open ? ok({ thread: "t", note: "" }) : no(new Error("Closed."))), takes)),
      keep: () => {},
      after: (ms, f) => {
        const t = setTimeout(f, ms);
        return () => clearTimeout(t);
      },
    });
    const off = beforeAway(() => out.hurry());
    out.send({ text: "water the plants", where: "garden", how: null });
    return { out, off, close: vi.fn(() => void (open = false)) };
  }

  it("closes at once with nothing to finish", () => {
    const close = vi.fn();
    putAway(close);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("starts a held task before the sockets close", async () => {
    const { out, off, close } = held(1_000);
    putAway(close);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(out.current[0].state).toBe("started");
    expect(close).toHaveBeenCalledTimes(1);
    off();
  });

  it("closes after a few seconds all the same", async () => {
    const { off, close } = held(60_000);
    putAway(close);
    await vi.advanceTimersByTimeAsync(GRACE_MS);
    expect(close).toHaveBeenCalledTimes(1);
    off();
  });

  it("keeps them open when the app is back first", async () => {
    const { out, off, close } = held(1_000);
    putAway(close);
    back();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(out.current[0].state).toBe("started");
    expect(close).not.toHaveBeenCalled();
    off();
  });
});

it("closes sockets iOS left dead by stopping the app first", () => {
  vi.useFakeTimers();
  const off = beforeAway(() => new Promise(() => {}));
  const close = vi.fn();
  putAway(close);
  vi.setSystemTime(Date.now() + 60_000);
  back();
  expect(close).toHaveBeenCalledTimes(1);
  off();
  vi.useRealTimers();
});

describe("a build that can ask iOS for time", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("asks only when there's something to finish, and gives it back once it's done", async () => {
    const over = vi.fn();
    const ask = vi.fn(() => over);
    putAway(() => {}, ask);
    expect(ask).not.toHaveBeenCalled();
    const off = beforeAway(() => new Promise((ok) => setTimeout(ok, 9_000)));
    const close = vi.fn();
    putAway(close, ask);
    await vi.advanceTimersByTimeAsync(GRACE_MS + 1_000);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(close).toHaveBeenCalledTimes(1);
    expect(over).toHaveBeenCalledTimes(1);
    off();
  });

  it("gives it back when the app is back first, and when it takes too long", async () => {
    const off = beforeAway(() => new Promise(() => {}));
    const over = vi.fn();
    const close = vi.fn();
    putAway(close, () => over);
    await vi.advanceTimersByTimeAsync(ASKED_MS);
    expect([close.mock.calls.length, over.mock.calls.length]).toEqual([1, 1]);
    putAway(close, () => over);
    back();
    await vi.advanceTimersByTimeAsync(ASKED_MS);
    expect([close.mock.calls.length, over.mock.calls.length]).toEqual([1, 2]);
    off();
  });
});
