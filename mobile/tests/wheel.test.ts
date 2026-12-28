// The time wheels (wheel.ts): what they start at is what they give back.
import { expect, it } from "vitest";
import { clockOf, wheelsOf } from "@/lib/wheel";

it("gives back any time it's set to, on either clock", () => {
  for (const h24 of [true, false]) for (const c of [0, 5, 487, 719, 720, 725, 1320, 1439]) expect(clockOf(wheelsOf(c, h24), h24), `${c} ${h24}`).toBe(c);
});

it("starts a 12-hour clock's wheel at 12, and keeps a minute between fives", () => {
  const w = wheelsOf(7, false);
  expect(w.hours[0]).toBe("12");
  expect([w.hour, w.half]).toEqual([0, 0]);
  expect(w.minutes).toHaveLength(13);
  expect(w.minutes[w.minute]).toBe("07");
});
