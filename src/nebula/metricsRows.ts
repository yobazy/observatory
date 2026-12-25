// The Metrics page's rows: one a screen, whatever apps it's opened on, and
// when and where an error last happened. Pure, tested in tests/metrics.test.mjs.
import { durationText, type MetricsSummary, type MetricsTasks } from "./metricsSchema.ts";
import { nameOf } from "./metricsWords.ts";

export interface ScreenLine {
  name: string;
  /** Most opened first. */
  apps: MetricsSummary["screens"];
  opens: number;
  totalMs: number;
  /** The apps' own medians, lowest to highest: one can't be made of them. */
  median: string;
}

/** One line a screen, the most opened first. */
export function screenLines(screens: MetricsSummary["screens"]): ScreenLine[] {
  const by = new Map<string, MetricsSummary["screens"]>();
  for (const s of screens) by.set(s.name, [...(by.get(s.name) ?? []), s]);
  return [...by]
    .map(([name, rows]) => {
      const apps = [...rows].sort((a, b) => b.opens - a.opens);
      const medians = [...new Set(rows.flatMap((r) => r.medianMs ?? []).sort((a, b) => a - b).map(durationText))];
      return {
        name,
        apps,
        opens: apps.reduce((n, r) => n + r.opens, 0),
        totalMs: apps.reduce((n, r) => n + r.totalMs, 0),
        median: medians.length > 1 ? `${medians[0]} to ${medians[medians.length - 1]}` : (medians[0] ?? "–"),
      };
    })
    .sort((a, b) => b.opens - a.opens || b.totalMs - a.totalMs);
}

/** When something last happened: "2:05 PM" today, "Yesterday", else "Dec 18". */
export function lastDay(at: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (day(at) === before.toDateString()) return "Yesterday";
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** Where an error happens and in which version it last did: "On Decisions
 *  (9), Usage (2) · last in 0.28.0". Null when neither was noted (events
 *  from before they were, or a count by an older server). */
export function errorPlace(e: MetricsSummary["errors"][number]): string | null {
  const on = e.screens?.length ? `On ${e.screens.map((s) => `${nameOf(s.name)} (${s.count})`).join(", ")}` : "";
  return [on, e.version && `${on ? "last" : "Last"} in ${e.version}`].filter(Boolean).join(" · ") || null;
}

/** How the tasks went, one line each: what, its number, what that's of. Only
 *  what there's something to say about. */
export function taskLines(t: MetricsTasks): { what: string; value: string; of: string }[] {
  const some = (all: number, kind: string) => `of ${all} ${kind}`;
  const out = [
    t.leadMs !== null && { what: "Start to merge", value: durationText(t.leadMs), of: "half were quicker" },
    t.satMs !== null && { what: "Finished, waiting to merge", value: durationText(t.satMs), of: "half waited less" },
    t.reviewed > 0 && { what: "Failed a review", value: String(t.failedReview), of: some(t.reviewed, "reviewed") },
    t.checked > 0 && { what: "Failed a check", value: String(t.failedChecks), of: `${some(t.checked, "checked")}${t.reruns ? `, ${t.reruns} run again` : ""}` },
    t.watched > 0 && { what: "Waited on you", value: String(t.waited), of: `${some(t.watched, "watched")}${t.waitMs !== null ? `, ${durationText(t.waitMs)} in the middle one` : ""}` },
    t.watched > 0 && { what: "You wrote again once it was up for review", value: String(t.back), of: some(t.watched, "watched") },
    t.nudged > 0 && { what: "Needed a nudge", value: String(t.nudged), of: some(t.watched, "watched") },
    t.undone > 0 && { what: "Undone after it merged", value: String(t.undone), of: some(t.merged, "merged") },
  ];
  return out.filter((l) => l !== false);
}
