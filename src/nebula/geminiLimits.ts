// Antigravity reports remaining quota per model family. Only the two Gemini
// windows belong on this chip. Never return raw command output to the UI.
import type { ProviderLimits } from "./planLimits";

export function geminiLimits(text: string, now: number, last?: ProviderLimits): ProviderLimits {
  const result: ProviderLimits = {
    provider: "gemini", status: "ok", session: null, weekly: null, monthly: null,
    fableWeekly: null, extra: null, plan: null, error: null, updatedAt: now,
  };
  for (const line of text.split(/\r?\n/)) {
    const [family, limit, remaining, at] = line.split("\t").map((s) => s.trim());
    if (family !== "Gemini Models" || !/^\d+(?:\.\d+)?%$/.test(remaining)) continue;
    const key = limit === "Five Hour Limit Remaining" ? "session" : limit === "Weekly Limit Remaining" ? "weekly" : null;
    const left = Number(remaining.slice(0, -1));
    if (!key || left > 100) continue;
    const resetsAt = Date.parse(at);
    result[key] = {
      usedPercent: 100 - left,
      windowMinutes: key === "session" ? 300 : 10_080,
      resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
    };
  }
  if (result.session || result.weekly) return result;
  return {
    ...(last ?? result), status: "error", updatedAt: last?.updatedAt ?? 0,
    error: "Couldn't read Gemini limits. Check agy usage on this machine.",
  };
}
