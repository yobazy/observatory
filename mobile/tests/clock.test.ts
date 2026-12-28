import { expect, it } from "vitest";
import { asClock } from "@/lib/clock";

it("writes the times in some words as the phone does", () => {
  expect(asClock("22:00 to 08:30, Mon", false)).toBe("10 PM to 8:30 AM, Mon");
  expect(asClock("22:00 to 08:30, Mon", true)).toBe("22:00 to 08:30, Mon");
  expect(asClock("Off", false)).toBe("Off");
});
