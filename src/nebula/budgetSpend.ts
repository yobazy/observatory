// What the budgets count: every machine's agents as one, each log once. Also
// which machines aren't in it, and what an app tells each machine's own
// server of what the others spent (leadHandNote.ts), so a lead's tasks wait
// there by the same count with every app closed. Pure, so the tests load it.
import { costOf, mergeReports, summarize, totalTokens, type Tally, type UsageBucket, type UsageReport } from "./usageData.ts";
import type { Cards } from "./cards.ts";
import type { State } from "./store";

export type SpendState = Pick<State, "usage" | "prefs"> & Partial<Pick<State, "usageElsewhere" | "usageError" | "hubs">>;

/** Another machine's report: `told` when an app told this server of it. */
export type Elsewhere = State["usageElsewhere"][string];

/** Whether any budget is set: yours, or a project's own. */
export const budgeted = (prefs: State["prefs"], cards: Cards): boolean =>
  (prefs.dailyBudget ?? 0) > 0 || (prefs.weeklyBudget ?? 0) > 0 || Object.values(cards).some((c) => (c.dailyBudget ?? 0) > 0);

let last: { usage: UsageReport; elsewhere: unknown; hubs: string; report: UsageReport } | null = null;

/** Every machine's use as one report, or null before this machine's is read.
 *  A machine that's been taken off the list no longer counts. */
export function budgetReport(s: SpendState): UsageReport | null {
  if (!s.usage) return null;
  const hubs = Object.keys(s.hubs ?? {}).join("\n");
  if (last?.usage === s.usage && last.elsewhere === s.usageElsewhere && last.hubs === hubs) return last.report;
  const others = Object.entries(s.usageElsewhere ?? {}).flatMap(([name, e]) =>
    e.report && (e.told || s.hubs?.[name]) ? [{ machine: e.told ? null : name, report: e.report }] : [],
  );
  const report = others.length ? mergeReports([{ machine: null, report: s.usage }, ...others]) : s.usage;
  last = { usage: s.usage, elsewhere: s.usageElsewhere, hubs, report };
  return report;
}

/** Today's use, and whose: every machine's while a budget is set, which keeps
 *  the others read. With none they're read only while Usage is open, so it's
 *  this machine's alone. */
export function todayOf(s: State, cards: Cards): Tally | null {
  const report = budgeted(s.prefs, cards) ? budgetReport(s) : s.usage;
  return report && summarize(report, s, { days: 1 }).today;
}

/** The machines todayOf() counts, in words; "" when there's only this one. */
export function todayWhose(s: SpendState, cards: Cards): string {
  const others = Object.keys(s.hubs ?? {}).length;
  if (!others) return "";
  const n = budgeted(s.prefs, cards) ? countedToo(s).length : 0;
  return n === others ? "all machines" : n ? `${n + 1} of ${others + 1} machines` : "this machine";
}

/** The other machines the budgets count now. */
export const countedToo = (s: SpendState): string[] => Object.keys(s.hubs ?? {}).filter((name) => s.usageElsewhere?.[name]?.report);

/** What isn't in the count, in words: a machine that can't be reached or
 *  read, and since when. `names`: the machines there are. */
export function notCounted(s: SpendState, time: (ms: number) => string, names = Object.keys(s.hubs ?? {})): string[] {
  return names.flatMap((name) => {
    const [link, got] = [s.hubs?.[name], s.usageElsewhere?.[name]];
    // A web page is one machine's own: it joins no others.
    if (!link) return [`What agents use on ${name} isn't counted here.`];
    const up = link.state === "connected";
    if (got?.report) return up && !got.error ? [] : [`${name} can't be ${up ? "read" : "reached"}, so what its agents used since ${time(got.at)} isn't counted.`];
    if (up) return [got?.error ? `${name} couldn't be read, so its agents aren't counted.` : `Reading ${name}…`];
    return [`${name} can't be reached, so its agents aren't counted.`];
  });
}

/** How long after the app opens a machine may still be on its way. */
const OPENING_MS = 30_000;

/** Whether what's been spent is still being added up, so a task that a budget
 *  may hold waits a moment. One that failed to be read isn't waited for. */
export function stillAdding(s: SpendState, sinceOpened: number): boolean {
  if (!s.usage) return !s.usageError;
  return Object.entries(s.hubs ?? {}).some(([name, h]) => !s.usageElsewhere?.[name] && (h.state === "connected" || (h.state === "connecting" && sinceOpened < OPENING_MS)));
}

// ---- telling a machine's server ----

/** One thread's hour on a machine: when, what it cost, its tokens, whose, and where. */
export type SpentRow = [hour: number, cost: number, tokens: number, source: UsageBucket["source"], session: string, place: string];

const TOLD_S = 8 * 86_400;

/** What to tell a machine's server was spent elsewhere: nothing without a
 *  budget; undefined, which leaves what it was last told, while it's still
 *  being added up here or can't be read. */
export function tellSpent(s: SpendState, cards: Cards, sinceOpened: number, rows: (r: UsageReport) => SpentRow[]): SpentRow[] | undefined {
  if (!budgeted(s.prefs, cards)) return [];
  const report = stillAdding(s, sinceOpened) ? null : budgetReport(s);
  return report ? rows(report) : undefined;
}

/** The last week on every machine but `machine` itself (null: this one), an
 *  hour of a thread a row. `place` gives a log's folder as that machine has it. */
export function spentElsewhere(report: UsageReport, machine: string | null, place: (b: UsageBucket) => string, now = Date.now() / 1000): SpentRow[] {
  const rows = new Map<string, SpentRow>();
  for (const b of report.buckets) {
    const cost = costOf(b, b.model);
    if ((b.machine ?? null) === machine || cost === null || b.hour < now - TOLD_S) continue;
    const at = place(b);
    const key = [b.hour, b.source, b.session, at].join("\n");
    const was = rows.get(key);
    rows.set(key, [b.hour, (was?.[1] ?? 0) + cost, (was?.[2] ?? 0) + totalTokens(b), b.source, b.session, at]);
  }
  return [...rows.values()].map((r) => [r[0], Math.round(r[1] * 1e4) / 1e4, r[2], r[3], r[4], r[5]]);
}

/** Those rows as a report again, on the machine that was told. */
export const toldReport = (rows: readonly SpentRow[]): UsageReport => ({
  sources: [],
  files: 0,
  buckets: rows.map(([hour, recordedCost, output, source, session, cwd]) => ({ hour, recordedCost, output, source, session, cwd, model: "", responses: 1, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 })),
});
