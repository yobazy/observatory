// Usage (S75): one card per machine, since each machine reads the limits of
// the account it's signed in with, but one card for machines signed in to the
// same account (the pc and the Mac usually are), so the same numbers don't
// show twice. Nothing says which account a machine uses, so it's told by
// the numbers: the same providers on the same plans with the same windows
// (used percent and reset time). Pure, so its tests run under Node.
import type { LimitWindow, LimitsReport, ProviderLimits } from "@shared/nebula/planLimits";

export interface UsageCard {
  /** The machines it's for, in the list's order. */
  hostIds: string[];
  report: LimitsReport;
}

/** Resets a provider reports for one account can differ by its rounding. */
const RESET_SLACK_MS = 2 * 60_000;

function sameWindow(a: LimitWindow | null, b: LimitWindow | null): boolean {
  if (!a || !b) return a === b;
  if (Math.round(a.usedPercent) !== Math.round(b.usedPercent) || a.windowMinutes !== b.windowMinutes) return false;
  if (a.resetsAt === null || b.resetsAt === null) return a.resetsAt === b.resetsAt;
  return Math.abs(a.resetsAt - b.resetsAt) <= RESET_SLACK_MS;
}

const readable = (r: LimitsReport) => r.providers.filter((p) => p.status === "ok");

function sameProvider(a: ProviderLimits, b: ProviderLimits): boolean {
  return (
    a.provider === b.provider &&
    a.plan === b.plan &&
    sameWindow(a.session, b.session) &&
    sameWindow(a.weekly, b.weekly) &&
    sameWindow(a.fableWeekly, b.fableWeekly) &&
    sameWindow(a.monthly, b.monthly)
  );
}

/** Whether two machines' reports are one account's: every provider either
 *  reads is read by both, the same. Two with nothing read aren't. */
export function sameAccount(a: LimitsReport, b: LimitsReport): boolean {
  const ra = readable(a);
  const rb = readable(b);
  if (!ra.length || ra.length !== rb.length) return false;
  return ra.every((p) => rb.some((q) => sameProvider(p, q)));
}

/** The cards, in the machines' order: a machine joins the first card whose
 *  account is its own. Machines with no report yet have no card. */
export function usageCards(reports: { hostId: string; report: LimitsReport | null }[]): UsageCard[] {
  const cards: UsageCard[] = [];
  for (const { hostId, report } of reports) {
    if (!report) continue;
    const same = cards.find((c) => sameAccount(c.report, report));
    if (same) same.hostIds.push(hostId);
    else cards.push({ hostIds: [hostId], report });
  }
  return cards;
}
