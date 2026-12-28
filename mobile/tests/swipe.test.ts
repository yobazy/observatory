// A card or a row pushed aside (swipe.ts): one buzz as letting go would do
// something, letting go does it, and a side with nothing to do only gives.
import { createElement } from "react";
import { act, create } from "react-test-renderer";
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ still: false, press: vi.fn() }));
vi.mock("react-native", () => ({ useWindowDimensions: () => ({ width: 440 }) }));
vi.mock("@/lib/haptics", () => ({ haptic: { press: m.press } }));
vi.mock("@/lib/motion", () => ({ useReduceMotion: () => m.still }));
vi.mock("@/nebula/decisions", () => ({}));

import { useSwipe } from "@/lib/swipe";
import { anims } from "./stubs/reanimated";
import { finger, type Pan } from "./stubs/gestures";

const did = vi.fn();
let s!: ReturnType<typeof useSwipe>;
const Row = (p: { left: boolean; right: boolean }) => ((s = useSwipe({ ...p, onAct: (side) => did(side), onGone: () => did("gone") })), null);
const row = (left = true, right = true) => {
  act(() => void create(createElement(Row, { left, right })));
  return finger(s.gesture as unknown as Pan);
};
beforeEach(() => {
  anims.length = 0;
  m.still = false;
  vi.clearAllMocks();
});

it("buzzes once however the finger wavers, then goes off and is gone", () => {
  const f = row();
  for (const x of [-60, -112, -106, -113, -140]) f.move(x, 0);
  expect(m.press).toHaveBeenCalledTimes(1);
  f.up(-200);
  expect(did.mock.calls).toEqual([["left"]]);
  anims.at(-1)!.end();
  expect(did.mock.calls).toEqual([["left"], ["gone"]]);
});

it("does nothing brought back, taken away, or short", () => {
  const f = row();
  f.move(-140, 0);
  f.move(-40, 0);
  f.up();
  f.move(-140, 0);
  f.up(0, true);
  f.move(-60, 0);
  f.up();
  expect(did).not.toHaveBeenCalled();
  expect(anims.map((a) => a.to)).toEqual([0, 0, 0]);
});

it("gives a little where there's nothing to do, even flung", () => {
  const f = row(false, true);
  f.move(-300, 0);
  expect(s.x.value).toBe(-18);
  f.up(-3000);
  expect(did).not.toHaveBeenCalled();
  f.move(130, 0);
  f.up();
  expect(did.mock.calls).toEqual([["right"]]);
});

it("just goes under Reduce Motion", () => {
  m.still = true;
  const f = row();
  f.move(-140, 0);
  f.up();
  expect(did.mock.calls).toContainEqual(["gone"]);
  expect(anims).toEqual([]);
});
