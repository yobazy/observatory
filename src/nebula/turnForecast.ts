import type { BatchTask } from "./batch";
import { medianMinutes } from "./dispatchHistory.ts";

export function taskFamily(text: string) {
  if (/\b(tests?|qa|verify|coverage|specs?)\b/i.test(text)) return "testing";
  if (/\b(review|audit|inspect|investigate|research)\b/i.test(text)) return "review";
  if (/\b(fix|bug|repair|crash|debug|broken|regression)\b/i.test(text)) return "fixes";
  if (/\b(docs?|write|explain|readme|document|summarize)\b/i.test(text)) return "writing";
  if (/\b(design|ui|layout|css|visual|redesign)\b/i.test(text)) return "design";
  return "implementation";
}

type Work = Pick<BatchTask, "text" | "projectId">;
const key = (t: Work) => t.projectId + "/" + taskFamily(t.text);

// First finished turn is a slot opening, not evidence of a successful job.
export function forecasts(tasks: BatchTask[], now: number) {
  const samples = new Map<string, number[]>();
  for (const t of tasks) {
    if (!t.projectId || t.mode === "existing_chat" || t.cancelled || !t.launchedAt || !t.firstFinish ||
        t.launchedAt < now - 90 * 86400_000 || t.firstFinish > now || t.firstFinish <= t.launchedAt) continue;
    const k = key(t);
    const list = samples.get(k) ?? [];
    list.push(t.firstFinish - t.launchedAt);
    samples.set(k, list);
  }
  const minutes = new Map<string, number>();
  for (const [k, list] of samples) if (list.length >= 5) minutes.set(k, Math.max(1, medianMinutes(list)!));
  return (task: Work) => minutes.get(key(task));
}

// Only rearrange eligible rows in their own positions within this batch.
// Manual priorities, dependency fan-out and unknown durations stay put.
export function shorterFirst(ordered: BatchTask[], unlocks: Map<string, number>, now: number) {
  if (!ordered.some(t => t.state === "pending" && t.policy?.learn)) return;
  const predict = forecasts(ordered, now);
  const groups = new Map<string, { index: number; minutes: number; task: BatchTask }[]>();
  ordered.forEach((t, index) => {
    if (t.state !== "pending" || !t.policy?.learn) return;
    const minutes = predict(t);
    if (!minutes || !t.planId) return;
    const k = [t.planId, t.policy.priority ?? "normal", unlocks.get(t.id) ?? 0].join("/");
    const rows = groups.get(k) ?? [];
    rows.push({ index, minutes, task: t });
    groups.set(k, rows);
  });
  for (const rows of groups.values()) {
    const sorted = [...rows].sort((a, b) => a.minutes - b.minutes);
    rows.forEach((r, i) => { ordered[r.index] = sorted[i].task; });
  }
}
