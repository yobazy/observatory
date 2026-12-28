// A list the agents change while you read it (steady.ts, readBack.tsx): held
// under a finger, let through at rest, never held for what you did, and a
// place kept once you're away from the end. And a diff's lines near the screen.
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ layouts: 0 }));
vi.mock("react-native", () => ({ Appearance: {}, Platform: { OS: "ios", select: () => undefined }, StyleSheet: { create: (s: unknown) => s }, Text: "text" }));
vi.mock("@/lib/motion", () => ({ layoutNext: () => void m.layouts++, stillNow: () => false }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap() {} } }));
vi.mock("@/components/Motion", () => ({ Appear: "appear", Press: "press" }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));

import { useSteady } from "@/lib/steady";
import { useReadBack } from "@/lib/readBack";
import { DIFF_PART, near, runsOf, step } from "@/lib/diffRuns";

const at = (y: number) => ({ nativeEvent: { contentOffset: { y } } }) as never;

describe("a list the agents change", () => {
  let now: ReturnType<typeof useSteady<string[]>>;
  let r: ReactTestRenderer;
  const List = ({ rows, on }: { rows: string[]; on?: boolean }) => ((now = useSteady(rows, rows.join(), on)), null);
  const news = (rows: string[], on = true) => act(() => r.update(createElement(List, { rows, on })));
  const rest = (y: number) =>
    act(() => {
      now.list.onScrollBeginDrag();
      now.list.onScroll(at(y));
      now.list.onScrollEndDrag();
      vi.advanceTimersByTime(100);
    });
  beforeEach(() => {
    vi.useFakeTimers();
    m.layouts = 0;
    act(() => void (r = create(createElement(List, { rows: ["a", "b"] }))));
    vi.advanceTimersByTime(5_000);
    m.layouts = 0;
  });
  afterEach(() => void vi.useRealTimers());

  it("waits while a finger is on it or it glides, then moves the once", () => {
    act(() => now.list.onScrollBeginDrag());
    news(["b", "a"]);
    news(["b", "a", "c"]);
    expect(now.rows).toEqual(["a", "b"]);
    act(() => {
      now.list.onScrollEndDrag();
      now.list.onMomentumScrollBegin();
      vi.advanceTimersByTime(500);
    });
    expect(now.rows).toEqual(["a", "b"]);
    act(() => now.list.onMomentumScrollEnd(at(0)));
    expect(now.rows).toEqual(["b", "a", "c"]);
    expect(m.layouts).toBe(1);
  });

  it("scrolled down, changes around what you see, with nothing animated", () => {
    rest(400);
    expect(now.list.maintainVisibleContentPosition).toBeTruthy();
    news(["b", "a"]);
    expect(now.rows).toEqual(["b", "a"]);
    expect(m.layouts).toBe(0);
    rest(0);
    expect(now.list.maintainVisibleContentPosition).toBeUndefined();
  });

  it("shows what you did at once, even as it moves", () => {
    act(() => now.list.onScrollBeginDrag());
    now.yours();
    news(["b"]);
    expect(now.rows).toEqual(["b"]);
  });

  it("isn't held or animated while off (a search being typed)", () => {
    act(() => now.list.onTouchStart());
    news(["b"], false);
    expect(now.rows).toEqual(["b"]);
    expect(m.layouts).toBe(0);
  });
});

describe("reading back in a chat", () => {
  let now: ReturnType<typeof useReadBack>;
  let r: ReactTestRenderer;
  const Chat = ({ newest }: { newest: string }) => ((now = useReadBack(newest)), null);
  const news = (newest: string) => act(() => r.update(createElement(Chat, { newest })));

  it("keeps your place and says there's news only once something came in", () => {
    act(() => void (r = create(createElement(Chat, { newest: "1" }))));
    news("2");
    expect([now.news, now.list.maintainVisibleContentPosition]).toEqual([false, undefined]);
    act(() => now.list.onScroll(at(300)));
    expect(now.reading.current).toBe(true);
    expect(now.list.maintainVisibleContentPosition).toBeTruthy();
    expect(now.news).toBe(false);
    news("3");
    expect(now.news).toBe(true);
    act(() => now.list.onScroll(at(0)));
    expect([now.news, now.reading.current]).toEqual([false, false]);
  });
});

describe("a long diff", () => {
  it("draws the lines on the screen and one either side, whatever has been shown", () => {
    const { size, all } = runsOf(Array.from({ length: 2_000 }, (_, i) => i));
    expect(all.flat()).toHaveLength(2_000);
    expect(DIFF_PART % size).toBe(0);
    const tall = size * 19;
    // Its first line half way down the screen, then 1,000 lines on.
    expect(near(400, 800, tall, all.length)).toEqual({ from: 0, to: 3 });
    const deep = near(-19_000, 800, tall, all.length);
    expect(deep).toEqual({ from: 47, to: 54 });
    // Long gone past, or not come to: none.
    const past = near(-60_000, 800, tall, all.length);
    expect(past.from).toBeGreaterThan(past.to);
    expect(near(5_000, 800, tall, all.length).to).toBeLessThan(0);
  });

  it("after a fling draws the middle of the screen first, then a run more either side at a time", () => {
    const tall = 380;
    const next = { from: 47, to: 54 };
    let at = step({ from: 0, to: 4 }, next, { from: 50, to: 52 });
    expect(at).toEqual({ from: 51, to: 51 });
    at = step(at, next, { from: 50, to: 52 });
    expect(at).toEqual({ from: 50, to: 52 });
    for (let i = 0; i < 4; i++) at = step(at, next, { from: 50, to: 52 });
    expect(at).toEqual(next);
    // Off the page there's none, and back on it starts again.
    const gone = near(-60_000, 800, tall, 100);
    at = step(at, gone, gone);
    expect(at).toEqual(gone);
    expect(step(at, next, { from: 50, to: 52 })).toEqual({ from: 51, to: 51 });
  });
});
