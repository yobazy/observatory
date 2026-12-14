import { describe, expect, it } from "vitest";
import { readPushPrefs } from "@shared/nebula/pushPrefs";
import { clockWords, dragTo, hourLabels, nightBands, nudge, stripSpan, stripSummary, stripTimes, xOf } from "@/nebula/quietStrip";

// S108: the day strip's time math. Clock times are minutes since midnight.
const at = (h: number, m = 0) => h * 60 + m;

describe("the day strip's time math", () => {
  it("a drag snaps to the nearest 15 minutes: 22:00 moved 70 minutes lands on 23:15", () => {
    const width = 336;
    const span = 24 * 60;
    expect(dragTo({ grabbed: at(22), dx: (70 / span) * width, width, span, other: at(8), last: at(22) })).toBe(at(23, 15));
    expect(dragTo({ grabbed: at(22), dx: (67 / span) * width, width, span, other: at(8), last: at(22) })).toBe(at(23));
  });

  it("a drag wraps past midnight, and stops at the strip's ends", () => {
    const o = { width: 300, span: 21 * 60, other: at(8), last: at(23, 30) };
    expect(dragTo({ ...o, grabbed: at(23, 30), dx: (45 / o.span) * o.width })).toBe(at(0, 15));
    // Far left is 6 PM, far right 3 PM on a 21-hour strip.
    expect(dragTo({ ...o, grabbed: at(23, 30), dx: -1000 })).toBe(at(18));
    expect(dragTo({ ...o, grabbed: at(23, 30), dx: 1000 })).toBe(at(15));
    // A whole day's strip stops a step short of 6 PM again.
    expect(dragTo({ ...o, span: 1440, grabbed: at(23, 30), dx: 1000 })).toBe(at(17, 45));
  });

  it("a drag never puts an edge on the other one: it stays a step short", () => {
    const width = 288;
    const span = 1440;
    expect(dragTo({ grabbed: at(7, 30), dx: (30 / span) * width, width, span, other: at(8), last: at(7, 45) })).toBe(at(7, 45));
  });

  it("VoiceOver's steps are 15 minutes, wrap at midnight and skip the other edge", () => {
    expect(nudge(at(23, 45), 1, at(8))).toBe(0);
    expect(nudge(0, -1, at(8))).toBe(at(23, 45));
    expect(nudge(at(22, 10), 1, at(8))).toBe(at(22, 15));
    expect(nudge(at(22, 10), -1, at(8))).toBe(at(22));
    expect(nudge(at(7, 45), 1, at(8))).toBe(at(8, 15));
  });

  it("the strip runs 6 PM to 3 PM, longer when a check-in comes after 3 PM", () => {
    const only = stripTimes(readPushPrefs({ checkIns: ["12:00"] }));
    expect(stripSpan(only)).toBe(21 * 60);
    expect(stripSpan(stripTimes(readPushPrefs({ checkIns: ["12:00", "15:40"] })))).toBe(23 * 60);
    expect(stripSpan(stripTimes(readPushPrefs({})))).toBe(24 * 60);
    expect(xOf(at(18), 1260, 300)).toBe(0);
    expect(xOf(at(3), 1260, 300)).toBe(((9 * 60) / 1260) * 300);
  });

  it("the brief rises when quiet hours end if its time is inside them", () => {
    expect(stripTimes(readPushPrefs({ briefOn: true })).brief).toBe(at(8, 30));
    expect(stripTimes(readPushPrefs({ briefOn: true, briefAt: "07:00" })).brief).toBe(at(8));
    expect(stripTimes(readPushPrefs({ briefOn: true, briefAt: "07:00", quietHours: false })).brief).toBe(at(7));
    expect(stripTimes(readPushPrefs({})).brief).toBeNull();
  });

  it("check-ins inside quiet hours are marked as such", () => {
    expect(stripTimes(readPushPrefs({ checkIns: ["07:00", "12:00"] })).checkIns).toEqual([
      { clock: at(7), quiet: true },
      { clock: at(12), quiet: false },
    ]);
  });

  it("quiet hours past the strip's end come back at its start", () => {
    expect(nightBands({ from: at(22), to: at(8) }, 1260)).toEqual([{ start: 240, end: 840 }]);
    expect(nightBands({ from: at(17), to: at(8) }, 1440)).toEqual([
      { start: 1380, end: 1440 },
      { start: 0, end: 840 },
    ]);
    expect(nightBands(null, 1440)).toEqual([]);
  });

  it("times read in the device's clock", () => {
    expect(clockWords(at(22), false)).toBe("10 PM");
    expect(clockWords(at(8, 30), false)).toBe("8:30 AM");
    expect(clockWords(0, false)).toBe("12 AM");
    expect(clockWords(at(12), false)).toBe("12 PM");
    expect(clockWords(at(22), true)).toBe("22:00");
    expect(hourLabels(1260, 340, false).map((l) => l.label)).toEqual(["6 PM", "9 PM", "12 AM", "3 AM", "6 AM", "9 AM", "12 PM", "3 PM"]);
    // Crowded, every 6 hours.
    expect(hourLabels(1440, 300, true).map((l) => l.label)).toEqual(["18:00", "00:00", "06:00", "12:00", "18:00"]);
  });

  it("the line under it sums it up", () => {
    expect(stripSummary(readPushPrefs({ briefOn: true }), false)).toBe("Quiet 10 PM–8 AM · Brief on · 2 check-ins");
    expect(stripSummary(readPushPrefs({ quietHours: false, checkIns: ["12:00"] }), true)).toBe("Quiet hours off · Brief off · 1 check-in");
    expect(stripSummary(readPushPrefs({ quietFrom: "23:15", quietDays: [1, 2, 3, 4, 5], checkIns: [] }), false)).toBe("Quiet 11:15 PM–8 AM, weekdays · Brief off · No check-ins");
  });
});
