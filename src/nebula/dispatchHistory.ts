// A posted reply isn't proof of completion. Use explicit check-offs for
// turnaround, and keep incomplete tasks visible in the denominator.
import type { Batch } from "./batch";
import type { Agent } from "./types";
import type { Provider } from "./dispatchPolicy";

export interface Track {
  count: number;
  checked: number;
  failed: number;
  delay: number[];
  turnaround: number[];
}

export function trackRecord(batches: Batch[], agents: Record<string, Agent>, now: number) {
  const records = new Map<string, Track>();
  for (const batch of batches) {
    if (batch.at < now - 30 * 86400_000 || batch.at > now) continue;
    for (const t of batch.tasks) {
      const agent = t.agentId ? agents[t.agentId] : null;
      const kind = agent?.kind ?? t.routedKind ?? t.kind;
      if (!kind || (!t.launchedAt && t.state !== "failed")) continue;
      for (const key of [kind, ...(t.projectId ? [t.projectId + "/" + kind] : [])]) {
        const rec: Track = records.get(key) ?? {count: 0, checked: 0, failed: 0, delay: [], turnaround: []};
        rec.count++;
        if (!t.done && (t.state === "failed" || agent?.status === "terminated")) rec.failed++;
        if (t.launchedAt && t.launchedAt >= batch.at) rec.delay.push(t.launchedAt - batch.at);
        if (t.done) {
          rec.checked++;
          if (t.checkedAt && t.checkedAt >= batch.at) rec.turnaround.push(t.checkedAt - batch.at);
        }
        records.set(key, rec);
      }
    }
  }
  return records;
}

export function medianMinutes(entries: number[]): number | null {
  if (!entries.length) return null;
  const sorted = [...entries].sort((a,b) => a-b);
  return Math.round((sorted[Math.floor((entries.length-1)/2)] + sorted[Math.floor(entries.length/2)]) / 120_000);
}

// A hint, never a launch instruction. Avoid ranking a provider on a handful
// of pending tasks or one unusually successful run.
export function trackHint(records: Map<string, Track>, projectId: string): Provider | null {
  const a = records.get(projectId + "/claude");
  const b = records.get(projectId + "/codex");
  if (!a || !b || Math.min(a.checked + a.failed, b.checked + b.failed) < 5) return null;
  const gap = a.checked / a.count - b.checked / b.count;
  return Math.abs(gap) < 0.15 ? null : gap > 0 ? "claude" : "codex";
}
