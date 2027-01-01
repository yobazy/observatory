// Fixed plan limits for the preview (`npm run dev`, no app behind it), the
// shapes `plan_limits` answers with (planLimits.ts).
import type { LimitsReport } from "./planLimits.ts";

const MIN = 60_000;

export function mockLimits(now: number): LimitsReport {
  const base = { monthly: null, extra: null, error: null, updatedAt: now };
  return {
    providers: [
      {
        ...base,
        provider: "claude",
        status: "ok",
        plan: "max_20x",
        session: { usedPercent: 34, windowMinutes: 300, resetsAt: now + 192 * MIN },
        weekly: { usedPercent: 64, windowMinutes: 10_080, resetsAt: now + 1_039 * MIN },
        fableWeekly: { usedPercent: 19, windowMinutes: 10_080, resetsAt: now + 1_039 * MIN },
      },
      {
        ...base,
        provider: "codex",
        status: "ok",
        plan: "plus",
        session: { usedPercent: 83, windowMinutes: 300, resetsAt: now + 47 * MIN },
        weekly: { usedPercent: 91, windowMinutes: 10_080, resetsAt: now + (6 * 24 + 7) * 60 * MIN },
        fableWeekly: null,
      },
      {
        ...base,
        provider: "gemini",
        status: "ok",
        plan: null,
        session: { usedPercent: 12, windowMinutes: 300, resetsAt: now + 186 * MIN },
        weekly: { usedPercent: 4, windowMinutes: 10_080, resetsAt: now + 5 * 24 * 60 * MIN },
        fableWeekly: null,
      },
    ],
  };
}
