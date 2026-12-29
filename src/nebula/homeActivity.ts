// Home shows a piece of work once, even when a reviewer and builder both
// turned up. A workspace carries its own running threads. Finished work is a
// separate history of results, including results from ongoing workspaces.
import type { Agent } from "./types";
import type { WorkItem } from "./workItems";

const WEEK = 7 * 24 * 60 * 60 * 1000;

export function homeActivity(
  items: WorkItem<Agent>[],
  waiting: Set<string>,
  grouped: Set<string>,
  failed: (a: Agent) => boolean,
  now: number,
) {
  const running: Agent[] = [], finished: Agent[] = [];
  const shown = new Set([...waiting, ...grouped]);
  for (const { threads } of items) {
    if (threads.some((a) => waiting.has(a.id))) continue;
    const live = threads.filter((a) => !a.archived).sort((a, b) => b.status_changed_at - a.status_changed_at);
    const active = live.find((a) => a.status === "running");
    if (active) {
      if (!live.some((a) => grouped.has(a.id))) running.push(active);
    } else {
      const last = live[0];
      if (!last || last.status !== "finished" || failed(last) || last.status_changed_at < now - WEEK) continue;
      finished.push(last);
    }
    for (const a of live) shown.add(a.id);
  }
  const newest = (a: Agent, b: Agent) => b.status_changed_at - a.status_changed_at;
  return { running: running.sort(newest), finished: finished.sort(newest), shown };
}
