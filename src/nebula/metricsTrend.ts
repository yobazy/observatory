// Metrics › Over time (S207): what you got merged, week by week, and how the
// tasks behind it went (src-tauri/src/metrics/trend.rs). Weeks are this
// clock's, Monday to Sunday. Pure, tested in tests/metricsTrend.test.mjs.
import { durationText } from "./metricsSchema.ts";

export interface TrendMerge {
  t: number;
  repo: string;
}

export interface TrendTask {
  t: number;
  repo: string | null;
  leadMs: number;
  /** null: not watched from its start. */
  waited: boolean | null;
  /** null: it had no review. */
  failed: boolean | null;
}

export interface Trend {
  since: number;
  until: number;
  merged: TrendMerge[];
  tasks: TrendTask[];
  /** Why the machine that holds the metrics didn't answer; this one did. */
  hubError?: string;
}

export interface TrendWeek {
  /** Monday, 00:00 here. */
  start: number;
  /** The week it is now. */
  now: boolean;
  merged: number;
  /** Most first. */
  projects: { repo: string; merged: number }[];
  leadMs: number | null;
  /** Shares of the tasks it's known of; null when it is of none. */
  waited: number | null;
  failed: number | null;
}

/** Full weeks on each side of the comparison. */
const SPAN = 4;

const monday = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
};
/** By the calendar: a week the clocks change in isn't 168 hours. */
const weekAfter = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime();
};

function median(all: number[]): number | null {
  if (!all.length) return null;
  const v = [...all].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function share(all: (boolean | null)[]): number | null {
  const known = all.filter((x) => x !== null);
  return known.length ? known.filter(Boolean).length / known.length : null;
}

/** Most merged first, then by name. */
export function projectsOf(merged: TrendMerge[]): { repo: string; merged: number }[] {
  const by = new Map<string, number>();
  for (const m of merged) by.set(m.repo, (by.get(m.repo) ?? 0) + 1);
  return [...by].map(([repo, merged]) => ({ repo, merged })).sort((a, b) => b.merged - a.merged || a.repo.localeCompare(b.repo));
}

/** The weeks, oldest first, from the first with a merge in any project to
 *  this one; `repo` counts one project's alone, over the same weeks. */
export function weeksOf(trend: Trend, repo: string | null = null): TrendWeek[] {
  if (!trend.merged.length) return [];
  // The first week asked for starts at UTC's midnight, so here it may be short.
  const from = monday(trend.since) < trend.since ? weekAfter(monday(trend.since)) : trend.since;
  const first = Math.max(from, monday(Math.min(...trend.merged.map((m) => m.t))));
  const mine = <T extends { repo: string | null }>(all: T[]) => (repo === null ? all : all.filter((x) => x.repo === repo));
  const [merged, tasks] = [mine(trend.merged), mine(trend.tasks)];
  const out: TrendWeek[] = [];
  for (let start = first; start <= trend.until; start = weekAfter(start)) {
    const end = weekAfter(start);
    const inIt = (x: { t: number }) => x.t >= start && x.t < end;
    const m = merged.filter(inIt);
    const t = tasks.filter(inIt);
    out.push({
      start,
      now: end > trend.until,
      merged: m.length,
      projects: projectsOf(m),
      leadMs: median(t.map((x) => x.leadMs)),
      waited: share(t.map((x) => x.waited)),
      failed: share(t.map((x) => x.failed)),
    });
  }
  return out;
}

export interface Verdict {
  way: "up" | "down" | "same" | "tooFew";
  title: string;
  note: string;
}

/** Whether more gets merged: the last four full weeks against the four
 *  before. This week isn't over, so it's never in it. */
export function verdict(weeks: TrendWeek[]): Verdict {
  const full = weeks.filter((w) => !w.now);
  if (full.length < SPAN * 2) {
    const left = SPAN * 2 - full.length;
    return { way: "tooFew", title: "Too early to say", note: `It compares four full weeks with the four before, so it needs ${left} more ${left === 1 ? "week" : "weeks"}.` };
  }
  const sum = (w: TrendWeek[]) => w.reduce((n, x) => n + x.merged, 0);
  const [is, was] = [sum(full.slice(-SPAN)), sum(full.slice(-SPAN * 2, -SPAN))];
  const each = (n: number) => String(Math.round((n / SPAN) * 10) / 10);
  const note = `${each(is)} merged a week over the last four full weeks, ${each(was)} in the four before.`;
  // Within a tenth is how weeks go, not a change.
  if (Math.abs(is - was) <= was * 0.1) return { way: "same", title: "About the same", note };
  if (!was) return { way: "up", title: "Up from nothing", note };
  const times = is / was;
  if (times >= 2) return { way: "up", title: `${Math.round(times * 10) / 10} times as many`, note };
  return { way: is > was ? "up" : "down", title: `${is > was ? "Up" : "Down"} ${Math.round(Math.abs(times - 1) * 100)}%`, note };
}

/** A project's name, without whose it is. */
export const repoName = (repo: string) => repo.slice(repo.indexOf("/") + 1);

/** The table's words for one week. */
export function weekCells(w: TrendWeek): { lead: string; waited: string; failed: string } {
  const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);
  return { lead: durationText(w.leadMs), waited: pct(w.waited), failed: pct(w.failed) };
}

/** What came back, or null when it's something else. */
export function readTrend(raw: unknown): Trend | null {
  const r = raw as Partial<Trend> | null;
  if (!r || typeof r.since !== "number" || typeof r.until !== "number" || !Array.isArray(r.merged) || !Array.isArray(r.tasks)) return null;
  return r as Trend;
}
