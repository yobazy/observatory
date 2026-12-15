// Settings › Notifications' day strip (S108, the phone; S135, the desktop):
// quiet hours, the check-ins and the morning brief drawn on a strip of the
// day that starts at 6 PM, and the quiet hours' two edges dragged along it
// in 15-minute steps. Both apps' strips (mobile's QuietStrip.tsx through
// `@shared`, the desktop's components/QuietStrip.tsx) take their time math
// from here, pure, so its tests run under Node: where a time
// sits on the strip, what a drag lands on, the hour labels, and the line
// that sums it up. Times are minutes since midnight, as pushPrefs.ts's
// `minutesOf` gives them.
import { daysWords, minutesOf, type PushPrefs } from "./pushPrefs.ts";

export const DAY = 24 * 60;
/** The strip starts at 6 PM… */
export const STRIP_FROM = 18 * 60;
/** …and runs at least to 3 PM the next day: 21 hours. */
export const STRIP_LEAST = 21 * 60;
/** A handle moves in 15-minute steps. */
export const STEP = 15;

/** Minutes after the strip's start (6 PM) of a clock time, 0 to 1439. */
export const along = (clock: number) => (((clock - STRIP_FROM) % DAY) + DAY) % DAY;

/** The clock time `s` minutes into the strip. */
export const clockAt = (s: number) => (((Math.round(s) + STRIP_FROM) % DAY) + DAY) % DAY;

/** Whether `clock` falls in quiet hours from `from` to `to` (the next
 *  morning when `to` is earlier), whatever the day. */
export function inQuiet(clock: number, from: number, to: number): boolean {
  if (from === to) return false;
  return from < to ? clock >= from && clock < to : clock >= from || clock < to;
}

/** The parts of the strip the picture needs, in clock minutes. */
export interface StripTimes {
  quiet: { from: number; to: number } | null;
  checkIns: { clock: number; /** Inside quiet hours: it rolls into the next. */ quiet: boolean }[];
  /** The sunrise: the brief's time, or the end of quiet hours when its time
   *  falls inside them (the serve sends it then: serve/schedule.rs). */
  brief: number | null;
}

/** What `p` puts on the strip; `edges` stands in for quiet hours' edges
 *  while one is being dragged. */
export function stripTimes(p: PushPrefs, edges?: { from: number; to: number }): StripTimes {
  const from = edges?.from ?? minutesOf(p.quietFrom)!;
  const to = edges?.to ?? minutesOf(p.quietTo)!;
  const quiet = p.quietOn && from !== to ? { from, to } : null;
  const isQuiet = (m: number) => !!quiet && inQuiet(m, quiet.from, quiet.to);
  const at = minutesOf(p.briefAt)!;
  return {
    quiet,
    checkIns: p.checkIns.map((t) => minutesOf(t)!).map((clock) => ({ clock, quiet: isQuiet(clock) })),
    brief: p.briefOn ? (quiet && isQuiet(at) ? quiet.to : at) : null,
  };
}

/** How long the strip is, in minutes: 6 PM to 3 PM, longer when a mark or
 *  an edge sits after 3 PM (a 5 PM check-in), to the next whole hour past
 *  it with half an hour to spare; a whole day at most. */
export function stripSpan(t: StripTimes): number {
  const marks = [...t.checkIns.map((c) => c.clock), ...(t.brief === null ? [] : [t.brief]), ...(t.quiet ? [t.quiet.from, t.quiet.to] : [])];
  const last = Math.max(0, ...marks.map((m) => along(m) + 30));
  return Math.min(DAY, Math.max(STRIP_LEAST, Math.ceil(last / 60) * 60));
}

/** Where a clock time sits across a strip `width` wide. */
export const xOf = (clock: number, span: number, width: number) => (along(clock) / span) * width;

/** Where a handle lands, dragged `dx` from where it was grabbed (`grabbed`,
 *  a clock time): on the nearest 15 minutes, held to the strip, and never on
 *  the other edge (quiet hours from and to the same time are none), where
 *  it keeps `last`. */
export function dragTo(o: { grabbed: number; dx: number; width: number; span: number; other: number; last: number }): number {
  if (o.width <= 0) return o.last;
  // A whole day's strip ends where it starts: its last step is 5:45 PM.
  const max = o.span >= DAY ? DAY - STEP : Math.floor(o.span / STEP) * STEP;
  const s = Math.min(max, Math.max(0, Math.round((along(o.grabbed) + (o.dx / o.width) * o.span) / STEP) * STEP));
  const clock = clockAt(s);
  return clock === o.other ? o.last : clock;
}

/** One 15-minute step later (+1) or earlier (−1), as VoiceOver's swipe up
 *  and down adjust a handle, past midnight either way: a time between steps
 *  (22:10, typed in) goes to the next one that way. It skips the other
 *  edge. */
export function nudge(clock: number, dir: 1 | -1, other: number): number {
  const on = (dir > 0 ? Math.floor(clock / STEP) : Math.ceil(clock / STEP)) * STEP;
  const next = (on + dir * STEP + DAY) % DAY;
  return next === other ? (next + dir * STEP + DAY) % DAY : next;
}

/** Whether this device writes times on a 24-hour clock. */
export function clock24(fmt: (d: Date) => string = (d) => d.toLocaleTimeString([], { hour: "numeric" })): boolean {
  try {
    return /13/.test(fmt(new Date(2020, 0, 1, 13)));
  } catch {
    return false;
  }
}

/** "10 PM", "8:30 AM", "12 AM"; "22:00" on a 24-hour clock. */
export function clockWords(clock: number, h24: boolean): string {
  const h = Math.floor(clock / 60) % 24;
  const m = clock % 60;
  if (h24) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

/** The hour labels along the bottom: every 3 hours from 6 PM, or every 6
 *  when they'd crowd (under 46 points apart). */
export function hourLabels(span: number, width: number, h24: boolean): { s: number; label: string }[] {
  const every = width / (span / 180) < 46 ? 360 : 180;
  const out: { s: number; label: string }[] = [];
  for (let s = 0; s <= span; s += every) out.push({ s, label: clockWords(clockAt(s), h24) });
  return out;
}

/** The line that sums it up: "Quiet 10 PM–8 AM · Brief on · 2 check-ins". */
export function stripSummary(p: PushPrefs, h24: boolean): string {
  const quiet =
    p.quietOn && p.quietFrom !== p.quietTo
      ? `Quiet ${clockWords(minutesOf(p.quietFrom)!, h24)}–${clockWords(minutesOf(p.quietTo)!, h24)}${p.quietDays.every(Boolean) ? "" : `, ${daysWords(p.quietDays).toLowerCase()}`}`
      : "Quiet hours off";
  const n = p.checkIns.length;
  return [quiet, `Brief ${p.briefOn ? "on" : "off"}`, n ? `${n} check-in${n === 1 ? "" : "s"}` : "No check-ins"].join(" · ");
}

/** Quiet hours as stretches of the strip, in minutes along it: one, or two
 *  when they run past the strip's end and on from its start. */
export function nightBands(quiet: StripTimes["quiet"], span: number): { start: number; end: number }[] {
  if (!quiet) return [];
  const a = along(quiet.from);
  const b = along(quiet.to);
  const parts = a < b ? [[a, b]] : [[a, DAY], [0, b]];
  return parts.map(([start, end]) => ({ start, end: Math.min(end, span) })).filter((x) => x.end > x.start);
}

/** The stars of the night sky, fixed to the strip so dragging an edge
 *  shows more of them or fewer: `s` minutes along, `y` 0 to 1 down the
 *  sky's top two thirds, `r` a radius in points. */
export const STARS: { s: number; y: number; r: number }[] = (() => {
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 34 }, (_, i) => ({ s: Math.round((i + next() * 0.9) * (DAY / 34)), y: 0.08 + next() * 0.6, r: next() < 0.2 ? 1.25 : 0.75 }));
})();
