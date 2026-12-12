// Threads across machines (S75): a project that lives on the pc and the Mac
// lists both machines' threads together, and Home's Recent is every
// machine's. Thread ids are only unique on their own machine (both may have
// an `agent-1`), so each row carries its machine and is keyed by both. Pure,
// so its tests run under Node; the phone app imports it.
import type { Agent, Project, Worktree } from "./types";
import { rank } from "./priority.ts";
import { lastPromptedAt } from "./threadOrder.ts";

/** The part of a machine's world these read. */
export interface ThreadWorld {
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
}

/** A paired machine, its world, and its desktop's thread priorities (by
 *  agent id, as the desktop keeps them: they mean that machine's thread). */
export interface ThreadMachine {
  hostId: string;
  name: string;
  world: ThreadWorld;
  taskPriorities?: Record<string, string>;
}

export interface HostThread {
  /** `hostId/agentId`: unique across machines. */
  key: string;
  hostId: string;
  hostName: string;
  agent: Agent;
  worktree: Worktree | null;
  project: Project | null;
}

export const threadKey = (hostId: string, agentId: string) => `${hostId}/${agentId}`;

function rowOf(m: ThreadMachine, agent: Agent): HostThread {
  const worktree = m.world.worktrees[agent.worktree_id] ?? null;
  const project = worktree ? (m.world.projects[worktree.project_id] ?? null) : null;
  return { key: threadKey(m.hostId, agent.id), hostId: m.hostId, hostName: m.name, agent, worktree, project };
}

/** Its machine's priority, then the most recently prompted first, then the
 *  machines' order, then the daemon's: the desktop's thread order
 *  (threadOrder.ts), with each machine's priorities kept to its threads. */
function byOrder(machines: ThreadMachine[]) {
  const at = new Map(machines.map((m, i) => [m.hostId, i]));
  const prio = new Map(machines.map((m) => [m.hostId, m.taskPriorities]));
  return (a: HostThread, b: HostThread) =>
    rank(prio.get(a.hostId)?.[a.agent.id]) - rank(prio.get(b.hostId)?.[b.agent.id]) ||
    lastPromptedAt(b.agent) - lastPromptedAt(a.agent) ||
    (at.get(a.hostId) ?? 0) - (at.get(b.hostId) ?? 0) ||
    a.agent.sort_order - b.agent.sort_order ||
    a.agent.id.localeCompare(b.agent.id);
}

/** A project's threads from each of its locations (a machine and that
 *  machine's project id), unarchived, in one order. */
export function groupThreads(locations: { hostId: string; projectId: string }[], machines: ThreadMachine[]): HostThread[] {
  const rows: HostThread[] = [];
  for (const m of machines) {
    const here = new Set(locations.filter((l) => l.hostId === m.hostId).map((l) => l.projectId));
    if (!here.size) continue;
    for (const a of Object.values(m.world.agents)) {
      if (a.archived) continue;
      const row = rowOf(m, a);
      if (row.project && here.has(row.project.id)) rows.push(row);
    }
  }
  return rows.sort(byOrder(machines));
}

/** Waiting on you: a question, a permission prompt, a menu. */
const waiting = (a: Agent) => !a.archived && a.status === "needs_feedback";

/** What needs you on every machine: its machine's priority first, then the
 *  newest wait. `asking`: threads (by threadKey) whose turn ended on a reply
 *  that asks you to decide (the phone's S80), which wait on you too. */
export function needsYouAcross(machines: ThreadMachine[], asking: ReadonlySet<string> = new Set()): HostThread[] {
  const prio = new Map(machines.map((m) => [m.hostId, m.taskPriorities]));
  return machines
    .flatMap((m) =>
      Object.values(m.world.agents)
        .filter((a) => waiting(a) || (!a.archived && asking.has(threadKey(m.hostId, a.id))))
        .map((a) => rowOf(m, a)),
    )
    .sort(
      (a, b) =>
        rank(prio.get(a.hostId)?.[a.agent.id]) - rank(prio.get(b.hostId)?.[b.agent.id]) ||
        b.agent.status_changed_at - a.agent.status_changed_at ||
        a.key.localeCompare(b.key),
    );
}

export const RECENT_MS = 24 * 60 * 60_000;
export const RECENT_MAX = 30;

/** When a thread last did something: its status changed or it was prompted. */
const activeAt = (a: Agent) => Math.max(a.status_changed_at, lastPromptedAt(a));

/** Home's Recent: every machine's threads that are working or waiting, or
 *  did something in the last day, newest first, at most `max`. */
export function recentThreads(machines: ThreadMachine[], now: number, max = RECENT_MAX): HostThread[] {
  return machines
    .flatMap((m) =>
      Object.values(m.world.agents)
        .filter((a) => !a.archived && (a.status === "running" || a.status === "needs_feedback" || now - activeAt(a) <= RECENT_MS))
        .map((a) => rowOf(m, a)),
    )
    .sort((a, b) => activeAt(b.agent) - activeAt(a.agent) || a.key.localeCompare(b.key))
    .slice(0, max);
}
