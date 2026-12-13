import { describe, expect, it } from "vitest";
import { CLEAR_START, Once, isStarted, ReduceMotion, justMerged, markStarted, motionMs, newlyPaired, stepClear, takeStarted, tweenAt, tweenMs, type ClearState, type MotionSource } from "../src/lib/joy";

/** A Reduce Motion switch the test flips. */
function fakeSource(initial: boolean | "fails") {
  let fn: ((on: boolean) => void) | null = null;
  let resolve!: () => void;
  const read = new Promise<void>((r) => (resolve = r));
  const src: MotionSource = {
    isReduceMotionEnabled: () => {
      const p = initial === "fails" ? Promise.reject(new Error("no")) : Promise.resolve(initial);
      void p.finally(resolve).catch(() => {});
      return p;
    },
    addEventListener: (_e, f) => {
      fn = f;
      return { remove: () => (fn = null) };
    },
  };
  return { src, read, flip: (on: boolean) => fn?.(on), listening: () => fn !== null };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the Reduce Motion gate", () => {
  it("holds still until the setting is read, then follows it", async () => {
    const f = fakeSource(false);
    const rm = new ReduceMotion(f.src);
    expect(rm.still()).toBe(true);
    await f.read;
    await tick();
    expect(rm.still()).toBe(false);
  });

  it("follows Reduce Motion turned on and off while the app runs, telling its listeners", async () => {
    const f = fakeSource(false);
    const rm = new ReduceMotion(f.src);
    await f.read;
    await tick();
    const heard: boolean[] = [];
    rm.subscribe(() => heard.push(rm.still()));
    f.flip(true);
    f.flip(true);
    f.flip(false);
    expect(heard).toEqual([true, false]);
    rm.stop();
    expect(f.listening()).toBe(false);
  });

  it("stays still when Reduce Motion is on, and moves when it can't be read", async () => {
    const on = fakeSource(true);
    const a = new ReduceMotion(on.src);
    await on.read;
    await tick();
    expect(a.still()).toBe(true);
    const broken = fakeSource("fails");
    const b = new ReduceMotion(broken.src);
    await broken.read;
    await tick();
    expect(b.still()).toBe(false);
  });

  it("gives an animation no length while motion is reduced", () => {
    expect(motionMs(220, true)).toBe(0);
    expect(motionMs(220, false)).toBe(220);
    expect(tweenMs(10, 40, true)).toBe(0);
  });
});

describe("once per event", () => {
  it("fires a key the first time only", () => {
    const once = new Once();
    expect(once.take("merged:pc/agent-3")).toBe(true);
    expect(once.take("merged:pc/agent-3")).toBe(false);
    expect(once.take("merged:mac/agent-3")).toBe(true);
  });

  it("fires a key with a gap again only once the gap has passed", () => {
    const once = new Once();
    const gap = 15 * 60_000;
    expect(once.every("all-clear", 1_000, gap)).toBe(true);
    expect(once.every("all-clear", 1_000 + 60_000, gap)).toBe(false);
    expect(once.every("all-clear", 1_000 + gap - 1, gap)).toBe(false);
    expect(once.every("all-clear", 1_000 + gap, gap)).toBe(true);
  });
});

describe("All clear", () => {
  const run = (steps: { needs: number; reached?: string; focused?: boolean }[]) => {
    let s: ClearState = CLEAR_START;
    const fired: boolean[] = [];
    for (const n of steps) {
      const r = stepClear(s, { needs: n.needs, reached: n.reached ?? "mac,pc", focused: n.focused ?? true });
      s = r.state;
      fired.push(r.fire);
    }
    return fired;
  };

  it("fires when the last thread waiting on you is answered while Home is on screen", () => {
    expect(run([{ needs: 2 }, { needs: 1 }, { needs: 0 }, { needs: 0 }])).toEqual([false, false, true, false]);
  });

  it("doesn't fire when Home first loads with nothing waiting", () => {
    expect(run([{ needs: 0 }, { needs: 0 }])).toEqual([false, false]);
  });

  it("waits for Home when the last one was answered in its thread, and fires on coming back", () => {
    expect(run([{ needs: 1 }, { needs: 0, focused: false }, { needs: 0, focused: false }, { needs: 0 }, { needs: 0 }])).toEqual([false, false, false, true, false]);
  });

  it("owes nothing once something waits again before Home is back", () => {
    expect(run([{ needs: 1 }, { needs: 0, focused: false }, { needs: 1, focused: false }, { needs: 1 }])).toEqual([false, false, false, false]);
  });

  it("isn't fooled by a machine dropping out of reach, its threads gone from the list, nor by it coming back", () => {
    expect(run([{ needs: 2 }, { needs: 0, reached: "pc" }, { needs: 0, reached: "pc" }, { needs: 2 }])).toEqual([false, false, false, false]);
  });

  it("still fires with one machine asleep the whole time", () => {
    expect(run([{ needs: 1, reached: "pc" }, { needs: 0, reached: "pc" }])).toEqual([false, true]);
  });

  it("counts nothing while no machine is reached", () => {
    expect(run([{ needs: 1 }, { needs: 0, reached: "" }, { needs: 0 }])).toEqual([false, false, false]);
  });
});

describe("the other moments' triggers", () => {
  it("welcomes machines paired after the app saw its list, none at launch", () => {
    expect(newlyPaired(null, ["pc", "mac"])).toEqual([]);
    expect(newlyPaired([], ["pc"])).toEqual(["pc"]);
    expect(newlyPaired(["pc"], ["pc", "mac"])).toEqual(["mac"]);
    expect(newlyPaired(["pc", "mac"], ["pc"])).toEqual([]);
  });

  it("celebrates a task card reaching Merged while watched, not one opened merged", () => {
    expect(justMerged(2, { step: 3, tone: "done" })).toBe(true);
    expect(justMerged(1, { step: 3, tone: "done" })).toBe(true);
    expect(justMerged(null, { step: 3, tone: "done" })).toBe(false);
    expect(justMerged(3, { step: 3, tone: "done" })).toBe(false);
    expect(justMerged(2, { step: 2, tone: "bad" })).toBe(false);
  });

  it("gives a thread started from New task its pulse once", () => {
    markStarted("pc/agent-9");
    expect(isStarted("pc/agent-9")).toBe(true);
    expect(isStarted("pc/agent-9")).toBe(true);
    expect(takeStarted("pc/agent-9")).toBe(true);
    expect(isStarted("pc/agent-9")).toBe(false);
    expect(takeStarted("pc/agent-9")).toBe(false);
    expect(takeStarted("mac/agent-9")).toBe(false);
  });
});

describe("tweens", () => {
  it("eases a number from where it was to where it's going", () => {
    expect(tweenAt(20, 80, 0, 200)).toBe(20);
    expect(tweenAt(20, 80, 100, 200)).toBe(72.5);
    expect(tweenAt(20, 80, 200, 200)).toBe(80);
    expect(tweenAt(20, 80, 500, 200)).toBe(80);
    expect(tweenAt(80, 20, 100, 200)).toBe(27.5);
  });

  it("takes longer for a bigger change, never past 300 ms, and none for no change", () => {
    expect(tweenMs(40, 41, false)).toBe(153);
    expect(tweenMs(0, 100, false)).toBe(300);
    expect(tweenMs(40, 40, false)).toBe(0);
    expect(tweenMs(Number.NaN, 4, false)).toBe(0);
  });
});
