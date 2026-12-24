// When each usage limit resets, for the Usage view's countdowns: Codex's own
// rate-limit windows from its session logs (usage.rs), and the limit lines
// the CLIs print when they stop at one, read off their screens (limits.ts)
// or a Claude turn that failed on a rate limit (statusHooks.ts). This is the
// pure part: reading a reset time out of a line, and saying how long is
// left. Kept free of the app so its tests run under plain Node.
//
// The line formats and the countdown's shape follow Orca (MIT, Copyright
// (c) 2026 Lovecast Inc.): src/main/rate-limits/claude-limit-line.ts,
// src/shared/agent-usage/rate-limits/rate-limit-reset-format.ts

import { providerName, rolled, sections, type LimitsReport } from "./planLimits.ts";

export interface RateWindow {
  source: string;
  window: string;
  windowMinutes?: number | null;
  usedPercent?: number | null;
  /** Unix seconds. */
  resetsAt: number;
  seenAt: number;
}

/** How long until a reset, floored to whole units: "47m", "3h 54m",
 *  "6d 7h", and "now" once it's passed. A zero unit is left out. */
export function formatCountdown(ms: number): string {
  if (!(ms > 0)) return "now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "under a minute";
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/** "resets in 2h 14m", or "resets now". */
export const resetsIn = (at: number, now: number) => {
  const left = formatCountdown(at - now);
  return left === "now" ? "resets now" : `resets in ${left}`;
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** How far `zone` is ahead of UTC at `at`, in ms; 0 for an unknown zone. */
function zoneOffset(zone: string | undefined, at: number): number {
  if (!zone) return -new Date(at).getTimezoneOffset() * 60_000;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(at));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
    return Math.round((wall - at) / 60_000) * 60_000;
  } catch {
    return -new Date(at).getTimezoneOffset() * 60_000;
  }
}

/** The next time the clock in `zone` reads `hour:minute` (on `date` when
 *  given) after `now`. */
function nextAt(now: number, hour: number, minute: number, zone?: string, date?: { month: number; day: number; year?: number }): number {
  const off = zoneOffset(zone, now);
  const wallNow = new Date(now + off);
  const y = date?.year ?? wallNow.getUTCFullYear();
  const mo = date ? date.month : wallNow.getUTCMonth();
  const d = date ? date.day : wallNow.getUTCDate();
  let at = Date.UTC(y, mo, d, hour, minute) - off;
  if (!date && at <= now) at += 86_400_000;
  if (date && !date.year && at < now - 86_400_000) at = Date.UTC(y + 1, mo, d, hour, minute) - off;
  return at;
}

/** When a limit line says the limit resets, in ms, or null when it doesn't
 *  say. Reads Claude's "usage limit reached|<unix time>" and "resets 3pm
 *  (America/New_York)" / "resets Sep 30, 9am", and Codex's and Cursor's
 *  "try again in 2 hours 5 minutes", "try again at 3:05 PM" and "try again at
 *  Dec 27th, 2026 5:21 PM". */
export function parseReset(text: string, now: number): number | null {
  const legacy = text.match(/usage limit reached\|(\d{9,11})\b/i);
  if (legacy) return Number(legacy[1]) * 1000;
  const inN = text.match(/(?:try again|resets?|available again)\s+in\s+((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,and]*)+)/i);
  if (inN) {
    let ms = 0;
    for (const m of inN[1].matchAll(/(\d+)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi)) {
      const n = Number(m[1]);
      const u = m[2].toLowerCase();
      ms += u.startsWith("d") ? n * 86_400_000 : u.startsWith("h") ? n * 3_600_000 : u.startsWith("m") ? n * 60_000 : n * 1000;
    }
    if (ms > 0) return now + ms;
  }
  const at = text.match(
    /\b(?:resets?|try again)(?: at| on)?\s+(?:([A-Z][a-z]{2})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (?:(\d{4}),? )?(?:at )?)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b(?:\s*\(([^)]+)\))?/i,
  );
  if (at) {
    let hour = Number(at[4]) % 12;
    if (at[6].toLowerCase() === "pm") hour += 12;
    const minute = at[5] ? Number(at[5]) : 0;
    const month = at[1] ? MONTHS.indexOf(at[1].slice(0, 3).toLowerCase()) : -1;
    const date = month >= 0 ? { month, day: Number(at[2]), ...(at[3] ? { year: Number(at[3]) } : {}) } : undefined;
    return nextAt(now, hour, minute, at[7]?.trim(), date);
  }
  return null;
}

/** A limit this full is one to watch. */
export const NEAR_PERCENT = 80;

export interface ResetRow {
  /** What's limited: "Codex, 5-hour window", "Fix login (Claude)". */
  label: string;
  /** How full it is, when the provider says. */
  usedPercent?: number;
  /** When it resets (ms); null when that isn't known, or it just has. */
  at: number | null;
}

const WINDOW_NAME = (w: RateWindow) => {
  const m = w.windowMinutes ?? 0;
  if (m === 300) return "5-hour window";
  if (m === 10_080) return "weekly window";
  if (m >= 1440) return `${Math.round(m / 1440)}-day window`;
  if (m >= 60) return `${Math.round(m / 60)}-hour window`;
  return w.window === "secondary" ? "longer window" : "short window";
};

const SOURCE_NAME: Record<string, string> = { codex: "Codex", claude: "Claude", cursor: "Cursor" };

/** Every known reset still ahead (or within the last minute), soonest
 *  first: the plans' limits as the status bar reads them (`plans`), a
 *  provider's windows from its logs where those can't be read, then threads stopped at a limit
 *  whose line says when it lifts. A window a newer limit line supersedes
 *  isn't repeated. */
export function resetRows(
  windows: RateWindow[] | undefined,
  /** Limit lines, each with when it was seen (ms): "in 2 hours" counts from then. */
  hits: { label: string; text: string; at: number }[],
  now: number,
  plans: LimitsReport | null = null,
): ResetRow[] {
  const rows: ResetRow[] = [];
  const read = new Set<string>();
  for (const p of rolled(plans, now)?.providers ?? [])
    for (const s of sections(p)) {
      read.add(p.provider);
      rows.push({ label: `${providerName(p.provider)}, ${s.title.replace(/^[WM]/, (c) => c.toLowerCase())} window`, usedPercent: Math.round(s.window.usedPercent), at: s.window.resetsAt });
    }
  for (const w of windows ?? []) {
    if (read.has(w.source)) continue;
    const at = w.resetsAt * 1000;
    if (at < now - 60_000) continue;
    rows.push({
      label: `${SOURCE_NAME[w.source] ?? w.source}, ${WINDOW_NAME(w)}`,
      ...(typeof w.usedPercent === "number" ? { usedPercent: Math.round(w.usedPercent) } : {}),
      at,
    });
  }
  for (const h of hits) {
    const at = parseReset(h.text, h.at);
    if (at !== null && at >= now - 60_000) rows.push({ label: h.label, at });
  }
  return rows.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || 0);
}

/** The Limits card's order: what's nearly used up first, fullest first, then
 *  the rest as they come. */
export const nearFirst = (rows: ResetRow[]): ResetRow[] => {
  const near = (r: ResetRow) => (r.usedPercent ?? 0) >= NEAR_PERCENT;
  return [...rows.filter(near).sort((a, b) => b.usedPercent! - a.usedPercent!), ...rows.filter((r) => !near(r))];
};

/** When the next countdown changes: at the next whole minute (or hour,
 *  while more than a day is left) of the soonest reset. */
export function nextTick(ats: number[], now: number): number {
  let best = Infinity;
  for (const at of ats) {
    const left = at - now;
    if (left <= 0) continue;
    const unit = left > 86_400_000 ? 3_600_000 : 60_000;
    best = Math.min(best, (left % unit) + 1);
  }
  return Number.isFinite(best) ? Math.max(1_000, best) : 60_000;
}
