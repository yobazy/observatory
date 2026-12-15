import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readPushPrefs } from "../src/nebula/pushPrefs.ts";
import { clockWords, dragTo, hourLabels, nightBands, nudge, stripSpan, stripSummary, stripTimes, xOf } from "../src/nebula/quietStrip.ts";

// S108: the day strip's time math. Clock times are minutes since midnight.
const at = (h, m = 0) => h * 60 + m;

describe("the day strip's time math", () => {
  it("a drag snaps to the nearest 15 minutes: 22:00 moved 70 minutes lands on 23:15", () => {
    const width = 336;
    const span = 24 * 60;
    assert.equal(dragTo({ grabbed: at(22), dx: (70 / span) * width, width, span, other: at(8), last: at(22) }), at(23, 15));
    assert.equal(dragTo({ grabbed: at(22), dx: (67 / span) * width, width, span, other: at(8), last: at(22) }), at(23));
  });

  it("a drag wraps past midnight, and stops at the strip's ends", () => {
    const o = { width: 300, span: 21 * 60, other: at(8), last: at(23, 30) };
    assert.equal(dragTo({ ...o, grabbed: at(23, 30), dx: (45 / o.span) * o.width }), at(0, 15));
    // Far left is 6 PM, far right 3 PM on a 21-hour strip.
    assert.equal(dragTo({ ...o, grabbed: at(23, 30), dx: -1000 }), at(18));
    assert.equal(dragTo({ ...o, grabbed: at(23, 30), dx: 1000 }), at(15));
    // A whole day's strip stops a step short of 6 PM again.
    assert.equal(dragTo({ ...o, span: 1440, grabbed: at(23, 30), dx: 1000 }), at(17, 45));
  });

  it("a drag never puts an edge on the other one: it stays a step short", () => {
    const width = 288;
    const span = 1440;
    assert.equal(dragTo({ grabbed: at(7, 30), dx: (30 / span) * width, width, span, other: at(8), last: at(7, 45) }), at(7, 45));
  });

  it("VoiceOver's steps are 15 minutes, wrap at midnight and skip the other edge", () => {
    assert.equal(nudge(at(23, 45), 1, at(8)), 0);
    assert.equal(nudge(0, -1, at(8)), at(23, 45));
    assert.equal(nudge(at(22, 10), 1, at(8)), at(22, 15));
    assert.equal(nudge(at(22, 10), -1, at(8)), at(22));
    assert.equal(nudge(at(7, 45), 1, at(8)), at(8, 15));
  });

  it("the strip runs 6 PM to 3 PM, longer when a check-in comes after 3 PM", () => {
    const only = stripTimes(readPushPrefs({ checkIns: ["12:00"] }));
    assert.equal(stripSpan(only), 21 * 60);
    assert.equal(stripSpan(stripTimes(readPushPrefs({ checkIns: ["12:00", "15:40"] }))), 23 * 60);
    assert.equal(stripSpan(stripTimes(readPushPrefs({}))), 24 * 60);
    assert.equal(xOf(at(18), 1260, 300), 0);
    assert.equal(xOf(at(3), 1260, 300), ((9 * 60) / 1260) * 300);
  });

  it("the brief rises when quiet hours end if its time is inside them", () => {
    assert.equal(stripTimes(readPushPrefs({ briefOn: true })).brief, at(8, 30));
    assert.equal(stripTimes(readPushPrefs({ briefOn: true, briefAt: "07:00" })).brief, at(8));
    assert.equal(stripTimes(readPushPrefs({ briefOn: true, briefAt: "07:00", quietHours: false })).brief, at(7));
    assert.equal(stripTimes(readPushPrefs({})).brief, null);
  });

  it("check-ins inside quiet hours are marked as such", () => {
    assert.deepEqual(stripTimes(readPushPrefs({ checkIns: ["07:00", "12:00"] })).checkIns, [
      { clock: at(7), quiet: true },
      { clock: at(12), quiet: false },
    ]);
  });

  it("quiet hours past the strip's end come back at its start", () => {
    assert.deepEqual(nightBands({ from: at(22), to: at(8) }, 1260), [{ start: 240, end: 840 }]);
    assert.deepEqual(nightBands({ from: at(17), to: at(8) }, 1440), [
      { start: 1380, end: 1440 },
      { start: 0, end: 840 },
    ]);
    assert.deepEqual(nightBands(null, 1440), []);
  });

  it("times read in the device's clock", () => {
    assert.equal(clockWords(at(22), false), "10 PM");
    assert.equal(clockWords(at(8, 30), false), "8:30 AM");
    assert.equal(clockWords(0, false), "12 AM");
    assert.equal(clockWords(at(12), false), "12 PM");
    assert.equal(clockWords(at(22), true), "22:00");
    assert.deepEqual(hourLabels(1260, 340, false).map((l) => l.label), ["6 PM", "9 PM", "12 AM", "3 AM", "6 AM", "9 AM", "12 PM", "3 PM"]);
    // Crowded, every 6 hours.
    assert.deepEqual(hourLabels(1440, 300, true).map((l) => l.label), ["18:00", "00:00", "06:00", "12:00", "18:00"]);
  });

  it("the line under it sums it up", () => {
    assert.equal(stripSummary(readPushPrefs({ briefOn: true }), false), "Quiet 10 PM–8 AM · Brief on · 2 check-ins");
    assert.equal(stripSummary(readPushPrefs({ quietHours: false, checkIns: ["12:00"] }), true), "Quiet hours off · Brief off · 1 check-in");
    assert.equal(stripSummary(readPushPrefs({ quietFrom: "23:15", quietDays: [1, 2, 3, 4, 5], checkIns: [] }), false), "Quiet 11:15 PM–8 AM, weekdays · Brief off · No check-ins");
  });
});
