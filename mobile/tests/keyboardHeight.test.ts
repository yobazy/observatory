// How far the keyboard reaches (keyboard.ts): from where it is already, put
// right when iOS skipped saying it was on its way, and nothing when not asked.
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ height: 0, moves: 0, on: {} as Record<string, (e: unknown) => void> }));
vi.mock("react-native", () => ({
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  Keyboard: {
    metrics: () => (m.height ? { height: m.height } : undefined),
    addListener: (name: string, f: (e: unknown) => void) => ((m.on[name] = f), { remove: () => delete m.on[name] }),
    scheduleLayoutAnimation: () => void m.moves++,
  },
  Platform: { OS: "ios" },
}));

vi.mock("expo-router/react-navigation", () => ({ HeaderHeightContext: {} }));

import { useKeyboardHeight } from "@/lib/keyboard";

let h = 0;
const Sheet = ({ on }: { on: boolean }) => ((h = useKeyboardHeight(true, on)), null);
let r: ReactTestRenderer;
beforeEach(() => Object.assign(m, { height: 0, moves: 0, on: {} }));

it("starts over a keyboard that's already up", () => {
  m.height = 336;
  act(() => void (r = create(createElement(Sheet, { on: true }))));
  expect(h).toBe(336);
});

it("is put right by the keyboard having come, when nothing said it would", () => {
  act(() => void (r = create(createElement(Sheet, { on: true }))));
  act(() => m.on.keyboardDidShow({ endCoordinates: { height: 336 } }));
  expect(h).toBe(336);
  act(() => m.on.keyboardDidHide({}));
  expect(h).toBe(0);
});

it("hears nothing when not asked, and drops what it had", () => {
  m.height = 336;
  act(() => void (r = create(createElement(Sheet, { on: false }))));
  expect([h, Object.keys(m.on)]).toEqual([0, []]);
  act(() => r.update(createElement(Sheet, { on: true })));
  act(() => m.on.keyboardDidShow({ endCoordinates: { height: 336 } }));
  act(() => r.update(createElement(Sheet, { on: false })));
  expect([h, Object.keys(m.on)]).toEqual([0, []]);
});
