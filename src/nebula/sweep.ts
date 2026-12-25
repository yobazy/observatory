// Which worktrees have just gone, for the sweep of what their threads left
// running (S154, sweepRunner.ts). Pure, so its tests run under Node.
import { copyName } from "./copyName.ts";
import type { State } from "./store";

export type SweepState = Pick<State, "loaded" | "projects" | "worktrees" | "agents" | "machineOf" | "hubs">;

/** What load/sweep.rs needs to know of a worktree, and the machine it's on. */
export interface SweepAsk {
  machine: string | null;
  branch: string;
  worktree: string;
  repo: string;
  agents: string[];
}

/** Whether the list of `machine`'s things can be trusted to be all of them. */
const listed = (s: SweepState, machine: string | null) =>
  machine === null ? s.loaded : s.hubs[machine]?.state === "connected" && s.hubs[machine].loaded;

/** The worktree as it was in `s`, with every thread that was in it. */
export function askFor(s: SweepState, worktreeId: string): SweepAsk | null {
  const wt = s.worktrees[worktreeId];
  const project = wt && s.projects[wt.project_id];
  if (!wt || !project || wt.is_main) return null;
  return {
    machine: s.machineOf[wt.id] ?? null,
    branch: copyName(wt),
    worktree: wt.path,
    repo: project.repo_path,
    agents: Object.values(s.agents).filter((a) => a.worktree_id === wt.id).map((a) => a.id),
  };
}

/** The worktrees `was` had that `now` doesn't, on machines whose list is
 *  whole in both: one that dropped off, or was taken out of Settings, took
 *  its rows with it, and nothing there was removed. */
export function goneWorktrees(was: SweepState, now: SweepState): SweepAsk[] {
  if (was.worktrees === now.worktrees) return [];
  return Object.keys(was.worktrees).flatMap((id) => {
    const machine = was.machineOf[id] ?? null;
    if (now.worktrees[id] || !listed(was, machine) || !listed(now, machine)) return [];
    const ask = askFor(was, id);
    return ask && ask.agents.length ? [ask] : [];
  });
}

/** The ask as things stand a moment later: null when its folder is a
 *  worktree again, and without any thread that lives on in another. */
export function stillGone(ask: SweepAsk, now: SweepState): SweepAsk | null {
  if (!listed(now, ask.machine)) return null;
  if (Object.values(now.worktrees).some((w) => w.path === ask.worktree && (now.machineOf[w.id] ?? null) === ask.machine)) return null;
  const agents = ask.agents.filter((id) => !now.worktrees[now.agents[id]?.worktree_id ?? ""]);
  return agents.length ? { ...ask, agents } : null;
}

/** Every other checkout on the machine: work there isn't this worktree's. */
export function otherCheckouts(s: SweepState, ask: SweepAsk): string[] {
  const on = <T extends { id: string }>(rows: Record<string, T>) => Object.values(rows).filter((r) => (s.machineOf[r.id] ?? null) === ask.machine);
  const all = [...on(s.projects).map((p) => p.repo_path), ...on(s.worktrees).map((w) => w.path), ask.repo];
  return [...new Set(all)].filter((p) => p !== ask.worktree);
}

/** load/sweep.rs `Swept`. */
export interface Swept {
  stopped: { pid: number; name: string; ports: number[] }[];
  freed: number;
  kept: string | null;
}

/** "Stopped vite on :4477 and freed 11 GB, left by fix-login"; null when it
 *  did nothing. */
export function sweptNote(r: Swept, ask: Pick<SweepAsk, "branch" | "machine">, gb: (n: number) => string): string | null {
  const names = r.stopped.map((p) => (p.ports.length ? `${p.name} on :${p.ports.join(", :")}` : p.name));
  const parts = [names.length && `stopped ${names.join(", ")}`, r.freed > 0 && `freed ${gb(r.freed)}`].filter(Boolean).join(" and ");
  if (!parts) return null;
  return `${parts[0].toUpperCase()}${parts.slice(1)}, left by ${ask.branch}${ask.machine ? ` on ${ask.machine}` : ""}`;
}
