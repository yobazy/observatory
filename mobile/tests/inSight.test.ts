// Where you're typing stays in sight over New task's bar and the keyboard.
import { act, create } from "react-test-renderer";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ did: new Set<() => void>(), os: { OS: "ios" } }));
vi.mock("@/lib/motion", () => ({ stillNow: () => false }));
vi.mock("react-native", () => ({ Platform: m.os, Keyboard: { addListener: (_: string, f: () => void) => (m.did.add(f), { remove: () => void m.did.delete(f) }) } }));

import { scrollFor, useInSight } from "@/lib/inSight";

const scrollTo = vi.fn();
/** A form 700 tall, its task box from 100 on, `h` tall. */
function form(h: number) {
  let sight!: ReturnType<typeof useInSight>;
  const Form = () => ((sight = useInSight()), null);
  act(() => void create(createElement(Form)));
  const size = { h };
  const box = { measureLayout: (_: unknown, f: (x: number, y: number, w: number, h: number) => void) => f(0, 100, 300, size.h) };
  Object.assign(sight.page.ref, { current: { getInnerViewRef: () => ({}), scrollTo } });
  Object.assign(sight.task.ref, { current: box });
  const tall = (height: number) => sight.page.onLayout({ nativeEvent: { layout: { height } } } as never);
  tall(700);
  return { sight, tall, size };
}

describe("what's being typed, as the keyboard comes up", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    scrollTo.mockClear();
    m.did.clear();
    m.os.OS = "ios";
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => f());
  });

  it("scrolls only what's out of sight", () => {
    expect(scrollFor(200, 300, 0)).toBeNull();
    expect(scrollFor(500, 300, 0)).toBe(216);
    expect(scrollFor(500, 300, 400)).toBeNull();
  });

  it("a long draft opens at its end, where the cursor is", () => {
    const { sight, tall } = form(500);
    sight.task.onFocus();
    expect(scrollTo).not.toHaveBeenCalled();
    tall(300);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 316, animated: true });
  });

  it("tapped partway, it stays by the finger, not the end", () => {
    const { sight, tall } = form(500);
    sight.task.onPressIn({ nativeEvent: { locationY: 50 } } as never);
    sight.task.onFocus();
    tall(300);
    expect(scrollTo).not.toHaveBeenCalled();
    sight.task.onBlur();
    sight.task.onPressIn({ nativeEvent: { locationY: 300 } } as never);
    sight.task.onFocus();
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 130, animated: true });
  });

  it("a line tapped in a box already in use holds as the keyboard changes, not the draft's end", () => {
    const { sight, tall } = form(500);
    sight.task.onFocus();
    tall(300);
    scrollTo.mockClear();
    sight.page.onScroll({ nativeEvent: { contentOffset: { y: 0 } } } as never);
    sight.task.onPressIn({ nativeEvent: { locationY: 50 } } as never);
    tall(280);
    for (const f of m.did) f();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("an empty box tapped, then typed in past the page, shows its last words", () => {
    const { sight, tall, size } = form(120);
    sight.task.onFocus();
    tall(300);
    sight.task.onPressIn({ nativeEvent: { locationY: 10 } } as never);
    size.h = 900;
    sight.page.onScroll({ nativeEvent: { contentOffset: { y: 400 } } } as never);
    tall(300);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 716, animated: true });
  });

  it("a long draft typed into partway follows the line down as far as it grew", () => {
    const { sight, tall, size } = form(500);
    sight.task.onFocus();
    tall(300);
    sight.page.onScroll({ nativeEvent: { contentOffset: { y: 0 } } } as never);
    sight.task.onPressIn({ nativeEvent: { locationY: 50 } } as never);
    size.h = 800;
    tall(300);
    // 100 + 50 + 14, and the 300 it grew, with room under it.
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 180, animated: true });
  });

  it("leaves the browser and Android to do it", () => {
    m.os.OS = "web";
    const { sight, tall } = form(500);
    sight.task.onFocus();
    tall(300);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("nothing moves with no box in use", () => {
    const { sight, tall } = form(500);
    sight.task.onFocus();
    sight.task.onBlur();
    tall(300);
    for (const f of m.did) f();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
