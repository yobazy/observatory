import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeOut } from "@shared/nebula/homeOut";
import { back, beforeAway, GRACE_MS, putAway } from "@/nebula/beforeAway";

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
