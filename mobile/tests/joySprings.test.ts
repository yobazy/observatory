import { describe, expect, it } from "vitest";
import { DUR, SPRING, releaseVelocity, statusHaptic, threadStatuses } from "@/lib/joy";

describe("the phone's springs are the desktop's tokens", () => {
  it("as Animated.spring takes them: stiffness (2π/d)², damping 4π(1 − b)/d", () => {
    const sd = (s: { stiffness: number; damping: number }) => [Math.round(s.stiffness), Math.round(s.damping * 10) / 10];
    expect(sd(SPRING.release)).toEqual([987, 62.8]);
    expect(sd(SPRING.ui)).toEqual([439, 35.6]);
    expect(sd(SPRING.sheet)).toEqual([322, 35.9]);
    expect(sd(SPRING.gesture)).toEqual([247, 26.7]);
    expect(sd(SPRING.flung)).toEqual([247, 22]);
  });
  it("a press lands at once, as on the desktop", () => {
    expect(DUR.press).toBe(0);
  });
  it("a release hands over the finger's speed in points a second", () => {
    expect(releaseVelocity(0.8)).toBe(800);
    expect(releaseVelocity(-1.5)).toBe(-1500);
  });
});

describe("a batch of status changes earns one haptic", () => {
  const m = (o: Record<string, string>) => new Map(Object.entries(o));
  it("starting to wait on you warns, once for any number", () => {
    expect(statusHaptic(m({ a: "running", b: "running" }), m({ a: "needs_feedback", b: "needs_feedback" }))).toBe("warn");
  });
  it("waiting outranks a turn finishing in the same batch", () => {
    expect(statusHaptic(m({ a: "running", b: "running" }), m({ a: "finished", b: "needs_feedback" }))).toBe("warn");
  });
  it("a turn finishing says done, but not the one on screen, whose reply landing is felt there", () => {
    expect(statusHaptic(m({ a: "running" }), m({ a: "finished" }))).toBe("ok");
    expect(statusHaptic(m({ "h/a": "running" }), m({ "h/a": "finished" }), "h/a")).toBeNull();
    expect(statusHaptic(m({ "h/a": "running" }), m({ "h/a": "needs_feedback" }), "h/a")).toBeNull();
    expect(statusHaptic(m({ "h/a": "running", "h/b": "running" }), m({ "h/a": "finished", "h/b": "finished" }), "h/a")).toBe("ok");
  });
  it("threads new to the list (a snapshot) and nothing changing say nothing", () => {
    expect(statusHaptic(m({}), m({ a: "needs_feedback" }))).toBeNull();
    expect(statusHaptic(m({ a: "running" }), m({ a: "running" }))).toBeNull();
    expect(statusHaptic(m({ a: "idle" }), m({ a: "finished" }))).toBeNull();
  });
});

describe("a machine coming back says nothing of what changed while it was away", () => {
  const host = (online: boolean, status: string) => [{ id: "mac", online, agents: [{ id: "t1", status }] }];
  it("leaves offline machines out of the look", () => {
    expect([...threadStatuses(host(false, "running"))]).toEqual([]);
    expect([...threadStatuses(host(true, "running"))]).toEqual([["mac/t1", "running"]]);
  });
  it("its first look back online is a baseline: no buzz for a thread that started waiting meanwhile", () => {
    const awake = threadStatuses(host(true, "running"));
    const away = threadStatuses(host(false, "running"));
    const back = threadStatuses(host(true, "needs_feedback"));
    expect(statusHaptic(away, back)).toBeNull();
    // While it stays online, a change is felt.
    expect(statusHaptic(awake, back)).toBe("warn");
  });
});
