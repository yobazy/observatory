import { LIMIT_HIGH, LIMIT_WARN, STALE_MS, providerName, rolled, sections, type LimitsReport } from "./planLimits.ts";
import { formatCountdown } from "./resets.ts";

type Agent = "claude" | "codex";

function capacity(report: LimitsReport, agent: Agent, now: number) {
  const p = report.providers.find((row) => row.provider === agent);
  if (!p || p.status !== "ok" || !p.updatedAt || now - p.updatedAt >= STALE_MS) return null;
  // Fable's separate allowance doesn't constrain Opus. If several windows
  // are full, service needs the last one to reset.
  const windows = sections(p).filter((s) => s.key !== "fable");
  if (!windows.length || windows.some(({ window: w }) => !Number.isFinite(w.usedPercent) || w.usedPercent < 0)) return null;
  const [{ title, window: w }] = windows.sort((a, b) =>
    b.window.usedPercent - a.window.usedPercent ||
    (b.window.resetsAt ?? Infinity) - (a.window.resetsAt ?? Infinity));
  const left = Math.max(0, 100 - w.usedPercent);
  const amount = !left ? "full" : left < 1 ? "<1% left" : Math.floor(left) + "% left";
  const reset = w.resetsAt == null ? "" : ", resets in " + formatCountdown(w.resetsAt - now);
  return { used: w.usedPercent, text: providerName(agent) + " " + title.toLowerCase() + " " + amount + reset };
}

export function limitAdvice(read: LimitsReport | null, now: number) {
  const report = rolled(read, now);
  if (!report) return null;
  const claude = capacity(report, "claude", now);
  const codex = capacity(report, "codex", now);
  if (!claude || !codex) return null;
  // Preserve weekly capacity unless Claude is full or running low and
  // Codex has ample room. A full plan never wins.
  let agent: Agent | null = "claude";
  if (claude.used >= 100) agent = codex.used >= 100 ? null : "codex";
  else if (claude.used >= LIMIT_HIGH && codex.used < LIMIT_WARN) agent = "codex";
  return { agent, text: claude.text + " · " + codex.text };
}
