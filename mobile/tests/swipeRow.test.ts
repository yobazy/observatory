// A thread's row swiped away (SwipeRow.tsx) comes back to its place when its
// list goes on showing it, and only then.
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ useWindowDimensions: () => ({ width: 440 }), Appearance: {}, Platform: { OS: "ios", select: () => undefined }, StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 } }));
vi.mock("@/lib/haptics", () => ({ haptic: { press() {}, tap() {}, ok() {} } }));
vi.mock("@/lib/motion", () => ({ useReduceMotion: () => false }));
vi.mock("@/metrics/track", () => ({ track() {} }));
vi.mock("@/nebula/decisions", () => ({}));

import { SwipeRow } from "@/components/SwipeRow";
import { anims } from "./stubs/reanimated";
import { finger, type Pan } from "./stubs/gestures";

beforeEach(() => {
  vi.useFakeTimers();
  anims.length = 0;
});
afterEach(() => void vi.useRealTimers());

/** Archived by a swipe, its slide off the screen over. */
const swiped = (goes: boolean) => {
  let r!: ReactTestRenderer;
  act(() => void (r = create(createElement(SwipeRow, { swipes: { left: { label: "Archive", run: () => goes } }, children: null }))));
  const f = finger(r.root.find((n) => (n.type as unknown) === "pan").props.gesture as Pan);
  f.move(-140, 0);
  f.up();
  const off = anims.findLast((a) => a.to < -300)!;
  anims.length = 0;
  off.end();
  return { r, f };
};
const back = () => anims.some((a) => a.to === 0);

it("comes back when it's still listed, and swipes again", () => {
  const { f } = swiped(true);
  expect(back()).toBe(false);
  vi.runAllTimers();
  expect(back()).toBe(true);
  f.move(-140, 0);
  f.up();
  expect(anims.some((a) => a.to < -300)).toBe(true);
});

it("comes back at once when it wasn't put away", () => {
  swiped(false);
  expect(back()).toBe(true);
});

it("is left alone once it's gone from the list", () => {
  const { r } = swiped(true);
  act(() => r.unmount());
  vi.runAllTimers();
  expect(back()).toBe(false);
});
