// Build a proposal, never change a running batch. Only new worktrees
// with a verified repository identity can be placed on another machine.
import type { PlanTask } from "./router";
import type { MachineLoad } from "./machineLoad";
import { GB, shortage, diskFolder } from "./machineLoad.ts";

export interface Destination {
  id: string;
  machine: string | null;
  repo?: string;
  path: string;
  load?: MachineLoad | null;
  slots: number;
}

export function balancePlan(tasks: PlanTask[], destinations: Destination[]) {
  const placements = new Map<string | null, number>();
  const updated = tasks.map((t) => {
    if (t.target !== "project" || !t.projectId || t.needsChoice || t.mode === "existing_chat" || t.policy) return t;
    const current = destinations.find((d) => d.id === t.projectId);
    if (!current) return t;
    const candidates = destinations.filter((d) =>
      d.id === t.projectId || (t.mode === "new_worktree" && !t.skill && current.repo && current.repo === d.repo && current.machine !== d.machine));
    function score(d: Destination) {
      const n = placements.get(d.machine) ?? 0;
      const m = d.load;
      if (!m?.memory || d.slots <= n || shortage(m, diskFolder(d.path), n, d.machine ?? "here")) return -1;
      const room = Math.min(d.slots - n, Math.floor(m.memory.available / GB) - n);
      return room * (1 - (m.cpu?.used ?? 0.5)) / (1 + m.heavy.waiting.length);
    }
    const dest = candidates.reduce((best, d) => score(d) > score(best) ? d : best, current);
    placements.set(dest.machine, 1 + (placements.get(dest.machine) ?? 0));
    const provider = dest.machine ? undefined : "either" as const;
    // An unscheduled task runs while you're away, and balancing alone doesn't
    // change that: only your own schedule asks for a task to wait for you.
    return { ...t, projectId: dest.id, policy: { provider, reserve: provider ? 10 : undefined, independent: true } };
  });
  return updated;
}
