import { describe, expect, it } from "vitest";
import type { LimitsReport, ProviderLimits } from "@shared/nebula/planLimits";
import { sameAccount, usageCards } from "@/nebula/usageCards";

const HOUR = 3_600_000;
const claude = (over: Partial<ProviderLimits> = {}): ProviderLimits => ({
  provider: "claude",
  status: "ok",
  session: { usedPercent: 34, windowMinutes: 300, resetsAt: 10 * HOUR },
  weekly: { usedPercent: 64, windowMinutes: 10080, resetsAt: 90 * HOUR },
  fableWeekly: null,
  monthly: null,
  extra: null,
  plan: "max",
  error: null,
  updatedAt: 1,
  ...over,
});
const report = (...providers: ProviderLimits[]): LimitsReport => ({ providers });

describe("Usage cards across machines", () => {
  it("two machines on the same account share a card, read a minute apart", () => {
    const pc = report(claude());
    const mac = report(claude({ session: { usedPercent: 34.2, windowMinutes: 300, resetsAt: 10 * HOUR + 60_000 }, updatedAt: 9 }));
    expect(sameAccount(pc, mac)).toBe(true);
    expect(usageCards([{ hostId: "pc", report: pc }, { hostId: "mac", report: mac }]).map((c) => c.hostIds)).toEqual([["pc", "mac"]]);
  });

  it("another account's numbers, plan or providers get their own card", () => {
    const pc = report(claude());
    expect(sameAccount(pc, report(claude({ weekly: { usedPercent: 12, windowMinutes: 10080, resetsAt: 90 * HOUR } })))).toBe(false);
    expect(sameAccount(pc, report(claude({ plan: "pro" })))).toBe(false);
    expect(sameAccount(pc, report(claude(), claude({ provider: "codex" })))).toBe(false);
    // Nothing read on either side isn't evidence of one account.
    const none = report(claude({ status: "unavailable", session: null, weekly: null }));
    expect(sameAccount(none, none)).toBe(false);
    expect(
      usageCards([
        { hostId: "pc", report: pc },
        { hostId: "mac", report: report(claude({ plan: "pro" })) },
        { hostId: "air", report: null },
        { hostId: "box", report: report(claude()) },
      ]).map((c) => c.hostIds),
    ).toEqual([["pc", "box"], ["mac"]]);
  });
});
