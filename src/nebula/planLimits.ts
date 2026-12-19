// Plan limits (S73): how much of each subscription's 5-hour session and week
// is used, and when each resets, as the desktop's bottom bar and the phone
// show them. The windows come from the `plan_limits` command (src-tauri
// limits/); this is the pure part both apps share: percents, reset labels,
// which window heads a provider, the colour levels and the chip's text. The
// phone imports it as `@shared/nebula/planLimits`.
//
// After Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/shared/agent-usage/
// rate-limits/rate-limit-window-label.ts and rate-limit-reset-format.ts,
// src/renderer/src/components/status-bar/usage/usage-headline-sections.ts
// and StatusBarProviderSegment.tsx.

export interface LimitWindow {
  /** 0–100. */
  usedPercent: number;
  /** 300 (5h), 10080 (a week), 43200 (a month). */
  windowMinutes: number;
  /** Unix ms, when the provider says. */
  resetsAt: number | null;
}

export interface ExtraUsage {
  enabled: boolean;
  spent: number | null;
  limit: number | null;
  currency: string;
}

export interface ProviderLimits {
  provider: string;
  status: "ok" | "error" | "unavailable";
  session: LimitWindow | null;
  weekly: LimitWindow | null;
  /** Claude's own weekly limit on Fable. */
  fableWeekly: LimitWindow | null;
  /** Only for a plan with neither a session nor a week (a spend cap). */
  monthly: LimitWindow | null;
  extra: ExtraUsage | null;
  plan: string | null;
  error: string | null;
  /** Unix ms the windows were read; 0 for never. */
  updatedAt: number;
}

export interface LimitsReport {
  providers: ProviderLimits[];
}

/** One colour scale everywhere: green under 80%, yellow from 80, red from 90. */
export const LIMIT_WARN = 80;
export const LIMIT_HIGH = 90;
/** Windows kept through failed reads count as stale after this. */
export const STALE_MS = 30 * 60_000;

export type Level = "ok" | "warn" | "high";

/** By the percent as shown, so "80%" is never green. */
export function level(usedPercent: number): Level {
  const p = Math.round(clampPercent(usedPercent));
  return p >= LIMIT_HIGH ? "high" : p >= LIMIT_WARN ? "warn" : "ok";
}

const NAMES: Record<string, string> = { claude: "Claude", codex: "Codex" };

export const providerName = (id: string) => NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

export function clampPercent(n: number): number {
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
}

/** "34%". */
export const percentText = (used: number) => `${Math.round(clampPercent(used))}%`;

/** "66% left". */
export const leftText = (used: number) => `${100 - Math.round(clampPercent(used))}% left`;

/** How long until a reset, floored to whole units: "47m", "3h 54m", "6d 7h";
 *  "now" once it's passed. */
export function resetDuration(ms: number): string {
  if (!(ms > 0)) return "now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h >= 24) {
    const d = Math.floor(h / 24);
    return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
  }
  return mins % 60 ? `${h}h ${mins % 60}m` : `${h}h`;
}

/** A window's length as a label: "5h", "wk", "30d", "1h". */
export function windowLabel(minutes: number): string {
  if (minutes === 10_080) return "wk";
  if (minutes < 60) return `${minutes}m`;
  if (minutes % 10_080 === 0) return `${minutes / 10_080}wk`;
  if (minutes % 1_440 === 0) return `${minutes / 1_440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

/** What the chip puts after a percent: the time to reset, or the window's
 *  length when there's no reset time. */
export const resetLabel = (w: LimitWindow, now: number) =>
  w.resetsAt != null ? resetDuration(w.resetsAt - now) : windowLabel(w.windowMinutes);

/** "Resets in 3h 54m", "Resets now", or null without a reset time. */
export function resetsIn(w: LimitWindow, now: number): string | null {
  if (w.resetsAt == null) return null;
  const left = resetDuration(w.resetsAt - now);
  return left === "now" ? "Resets now" : `Resets in ${left}`;
}

/** A window as it stands at `now`: one whose reset has passed has started
 *  again at 0, with no countdown, until it's read again. */
export const rolledWindow = (w: LimitWindow | null, now: number): LimitWindow | null =>
  w && w.resetsAt != null && w.resetsAt <= now ? { ...w, usedPercent: 0, resetsAt: null } : w;

/** The report as it stands at `now` (the same object when nothing has
 *  reset), so a number read before a reset isn't shown after it. */
export function rolled<R extends LimitsReport | null | undefined>(report: R, now: number): R {
  if (!report || !resetTimes(report).some((at) => at <= now)) return report;
  return {
    ...report,
    providers: report.providers.map((p) => ({
      ...p,
      session: rolledWindow(p.session, now),
      weekly: rolledWindow(p.weekly, now),
      fableWeekly: rolledWindow(p.fableWeekly, now),
      monthly: rolledWindow(p.monthly, now),
    })),
  } as R;
}

/** The soonest reset still ahead (ms), or null: when to read again. */
export function nextReset(report: LimitsReport | null | undefined, now: number): number | null {
  const ahead = resetTimes(report).filter((at) => at > now);
  return ahead.length ? Math.min(...ahead) : null;
}

export interface Section {
  key: "session" | "weekly" | "fable" | "monthly";
  /** Short, beside a percent: "5h", "wk", "Fable", "mo". */
  short: string;
  /** In a card or a popover row: "5-hour", "Weekly", "Fable weekly", "Monthly". */
  title: string;
  window: LimitWindow;
}

/** A provider's windows in the bar's order: the session, the week, then
 *  Fable's week; the month only when there's neither a session nor a week. */
export function sections(p: ProviderLimits): Section[] {
  const out: Section[] = [];
  if (p.session) out.push({ key: "session", short: windowLabel(p.session.windowMinutes), title: "5-hour", window: p.session });
  if (p.weekly) out.push({ key: "weekly", short: "wk", title: "Weekly", window: p.weekly });
  if (p.fableWeekly) out.push({ key: "fable", short: "Fable", title: "Fable weekly", window: p.fableWeekly });
  if (p.monthly && !p.session && !p.weekly) out.push({ key: "monthly", short: "mo", title: "Monthly", window: p.monthly });
  return out;
}

/** The most-used window (the first on a tie), or null with none. */
export function tightest(p: ProviderLimits): Section | null {
  let best: Section | null = null;
  for (const s of sections(p)) if (!best || clampPercent(s.window.usedPercent) > clampPercent(best.window.usedPercent)) best = s;
  return best;
}

/** For sorting the popover: the most used of the plan's own windows (Fable's
 *  limit on one model left out), -1 with none. */
export function mostUsed(p: ProviderLimits): number {
  return Math.max(-1, ...sections(p).filter((s) => s.key !== "fable").map((s) => clampPercent(s.window.usedPercent)));
}

/** Most used first; a tie keeps the order given. */
export const byMostUsed = (list: ProviderLimits[]) => [...list].sort((a, b) => mostUsed(b) - mostUsed(a));

/** A provider at 80% or more keeps its chip when the bar is short of room. */
export function isUrgent(p: ProviderLimits): boolean {
  const t = tightest(p);
  return !!t && level(t.window.usedPercent) !== "ok";
}

/** What a chip shows: `···` while the first read is out, `--` with nothing
 *  to read, an alert when a read failed with no windows kept, the windows
 *  with an alert once those kept through failures are 30 minutes old. */
export type ChipState = "loading" | "unavailable" | "error" | "stale" | "ok";

export function chipState(p: ProviderLimits | null | undefined, now: number): ChipState {
  if (!p) return "loading";
  if (p.status === "unavailable") return "unavailable";
  const has = sections(p).length > 0;
  if (p.status === "error" && !has) return "error";
  if (p.status === "error" && now - p.updatedAt > STALE_MS) return "stale";
  return has ? "ok" : "unavailable";
}

export type ChipMode = "compact" | "detailed";

/** The chip's runs: a percent and, beside it, its label (muted). Compact:
 *  the most-used window's percent alone (Fable's named). Detailed: every
 *  window's percent and time to reset. */
export function chipParts(p: ProviderLimits, mode: ChipMode, now: number): { percent: string; label: string }[] {
  if (mode === "compact") {
    const t = tightest(p);
    return t ? [{ percent: percentText(t.window.usedPercent), label: t.key === "fable" ? "Fable" : "" }] : [];
  }
  return sections(p).map((s) => ({
    percent: percentText(s.window.usedPercent),
    label: s.key === "fable" ? "Fable" : resetLabel(s.window, now),
  }));
}

/** The chip as one line: "34%", "34% 3h 12m · 12% 4d 2h". */
export const chipText = (p: ProviderLimits, mode: ChipMode, now: number) =>
  chipParts(p, mode, now)
    .map((r) => (r.label ? `${r.percent} ${r.label}` : r.percent))
    .join(" · ");

/** "max_20x" → "Max 20x", "pro" → "Pro". */
export function planLabel(plan: string | null | undefined): string | null {
  const p = plan?.trim();
  if (!p) return null;
  return p
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()))
    .join(" ");
}

/** The chip's tooltip: the provider and plan, then each window. */
export function chipTitle(p: ProviderLimits, now: number): string {
  const head = [providerName(p.provider), planLabel(p.plan)].filter(Boolean).join(" · ");
  const rows = sections(p).map((s) => {
    const when = resetsIn(s.window, now);
    return `${s.title}: ${percentText(s.window.usedPercent)} used${when ? `, ${when.toLowerCase()}` : ""}`;
  });
  return [head, ...rows, p.error ?? ""].filter(Boolean).join("\n");
}

/** The providers that get a chip: those with something to read, or the
 *  first one (as `--`) when none has. */
export function barProviders(report: LimitsReport | null | undefined): ProviderLimits[] {
  if (!report) return [];
  const shown = report.providers.filter((p) => p.status !== "unavailable");
  return shown.length ? shown : report.providers.slice(0, 1);
}

/** The tightest window across every provider, for the phone's Home line:
 *  "Claude 34% · 3h 12m". */
export function headline(report: LimitsReport | null | undefined, now: number): { provider: string; text: string; level: Level } | null {
  let best: { p: ProviderLimits; s: Section } | null = null;
  for (const p of report?.providers ?? []) {
    const s = tightest(p);
    if (s && (!best || clampPercent(s.window.usedPercent) > clampPercent(best.s.window.usedPercent))) best = { p, s };
  }
  if (!best) return null;
  const { p, s } = best;
  const name = s.key === "fable" ? `${providerName(p.provider)} Fable` : providerName(p.provider);
  return { provider: p.provider, text: `${name} ${percentText(s.window.usedPercent)} · ${resetLabel(s.window, now)}`, level: level(s.window.usedPercent) };
}

/** Overage, when it's on: "$12.00 of $50.00 extra". */
export function extraText(e: ExtraUsage | null | undefined): string | null {
  if (!e?.enabled || e.limit == null) return null;
  const money = (n: number) => {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: e.currency || "USD" }).format(n);
    } catch {
      return `${n.toFixed(2)} ${e.currency}`;
    }
  };
  return `${money(e.spent ?? 0)} of ${money(e.limit)} extra`;
}

/** Every reset time ahead, for a countdown's next tick (resets.ts nextTick). */
export function resetTimes(report: LimitsReport | null | undefined): number[] {
  return (report?.providers ?? []).flatMap((p) => sections(p).flatMap((s) => (s.window.resetsAt != null ? [s.window.resetsAt] : [])));
}
