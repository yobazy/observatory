// Which of Claude and Codex New task should offer when the one it opened on
// is short of its plan (planLimits.ts): said before the task starts, where
// the limit card (limitCard.ts) speaks once a thread has stopped. It says
// nothing while the picked agent has room, and nothing on a number it can't
// trust. Pure, so its tests run under Node.
import { LIMIT_HIGH, LIMIT_WARN, STALE_MS, providerName, resetDuration, rolled, sections, type LimitsReport } from "./planLimits.ts";

export type Routed = "claude" | "codex";

export interface LimitAdvice {
  /** The one to use instead; null when both plans are full. */
  agent: Routed | null;
  /** "Claude 5-hour full, resets in 3h 12m · Codex weekly 60% left". */
  text: string;
}

/** The fullest of a plan's windows, or null when it wasn't read lately. */
function capacity(report: LimitsReport, agent: Routed, now: number) {
  const p = report.providers.find((row) => row.provider === agent);
  if (!p || p.status !== "ok" || !p.updatedAt || now - p.updatedAt >= STALE_MS) return null;
  // Fable's own allowance doesn't hold back the other models.
  const windows = sections(p).filter((s) => s.key !== "fable");
  if (!windows.length || windows.some(({ window: w }) => !Number.isFinite(w.usedPercent) || w.usedPercent < 0)) return null;
  // Of several full ones, the last to reset is the one that holds it.
  const [{ title, window: w }] = windows.sort(
    (a, b) => b.window.usedPercent - a.window.usedPercent || (b.window.resetsAt ?? Infinity) - (a.window.resetsAt ?? Infinity),
  );
  const left = Math.max(0, 100 - w.usedPercent);
  const amount = !left ? "full" : left < 1 ? "under 1% left" : `${Math.floor(left)}% left`;
  const reset = w.resetsAt == null ? "" : `, resets in ${resetDuration(w.resetsAt - now)}`;
  return { used: w.usedPercent, text: `${providerName(agent)} ${title.toLowerCase()} ${amount}${reset}` };
}

/** What to say about starting on `kind` now, or null for nothing. Codex's
 *  plan runs by the week and Claude's mostly by five hours, so Codex is
 *  spared sooner. */
export function limitAdvice(read: LimitsReport | null, kind: Routed, now: number): LimitAdvice | null {
  const report = rolled(read, now);
  const other: Routed = kind === "claude" ? "codex" : "claude";
  const mine = report && capacity(report, kind, now);
  const theirs = report && capacity(report, other, now);
  if (!mine || !theirs) return null;
  const text = `${mine.text} · ${theirs.text}`;
  if (mine.used >= 100) return { agent: theirs.used < 100 ? other : null, text };
  const short = mine.used >= (kind === "claude" ? LIMIT_HIGH : LIMIT_WARN);
  return short && theirs.used < LIMIT_WARN ? { agent: other, text } : null;
}
