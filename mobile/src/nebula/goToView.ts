// Go to and Next needing you (S107), the phone's side: every channel (a
// project, from every machine it's on) and every task and thread as the
// shared Go to ranks them (`@shared/nebula/goTo`), in the sheet's sections;
// and, in a thread, the next thread that waits on you. Pure, so the tests
// run it over fixtures; the sheet and the thread's header draw it.
import { withoutAddedLine } from "@shared/nebula/addedLines";
import { nextWaiting, rank, type GoToItem } from "@shared/nebula/goTo";
import { isAssistant } from "@shared/nebula/assistant";
import { byState, type Task } from "@shared/nebula/taskStates";
import { lastPromptedAt } from "@shared/nebula/threadOrder";
import type { ProjectGroup } from "@shared/nebula/projectGroups";
import type { Agent, Worktree } from "@shared/nebula/types";

export interface GoToRow extends GoToItem {
  /** Unique in the list: a thread's threadKey, `channel:` and a project group's key. */
  id: string;
  /** The line under its name: where a thread is (project · branch), a channel's repo. */
  detail: string;
  /** The thread, for its mark. */
  agent?: Agent;
  /** A thread's machine and id, to open it. */
  hostId?: string;
  agentId?: string;
  /** A channel's project group, for its icon and to open it. */
  group?: ProjectGroup;
}

export interface GoToSection {
  title: string;
  rows: GoToRow[];
}

/** With no text: this many channels and recent threads. With text: this many in each group. */
export const RECENT_CHANNELS = 5;
export const RECENT_THREADS = 10;
export const FOUND_MAX = 30;

/** A task needs you when it waits on you (a decision or a prompt); finished unread is New. */
export const needsYou = (t: Pick<Task, "state" | "why">) => t.state === "ready" && t.why !== "unread";

const firstLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 140);

/** Every channel and thread as a Go to row. A channel names its machine
 *  only when it's on one; goToLabel says it only when more than one is paired. */
export function goToRows(tasks: readonly (Task & { item?: { members: readonly { name: string }[] } })[], groups: readonly ProjectGroup[], nameOf = (_hostId: string, wt: Worktree) => wt.branch): GoToRow[] {
  const groupOf = new Map<string, ProjectGroup>();
  for (const g of groups) for (const l of g.locations) groupOf.set(`${l.hostId}\n${l.projectId}`, g);
  const latest = new Map<string, number>();
  const threads: GoToRow[] = [];
  for (const t of tasks) {
    if (t.agent.archived) continue;
    const g = t.project ? groupOf.get(`${t.hostId}\n${t.project.id}`) : undefined;
    const project = g?.name ?? t.project?.name ?? null;
    const branch = t.worktree && !t.worktree.is_main ? nameOf(t.hostId, t.worktree) : null;
    const prompt = t.agent.recent_prompts[t.agent.recent_prompts.length - 1]?.text;
    const recentAt = Math.max(t.since, lastPromptedAt(t.agent));
    if (g) latest.set(g.key, Math.max(latest.get(g.key) ?? 0, recentAt));
    threads.push({
      id: t.key,
      kind: "thread",
      name: t.agent.name,
      needsYou: needsYou(t),
      isNew: t.why === "unread",
      machine: t.hostName,
      recentAt,
      // Found by its review's name too (S161).
      extra: [project, branch, prompt ? firstLine(withoutAddedLine(prompt)) : null, ...(t.item?.members.map((m) => m.name).filter((n) => n !== t.agent.name) ?? [])].filter((x): x is string => !!x),
      detail: [project, branch].filter(Boolean).join(" · "),
      agent: t.agent,
      hostId: t.hostId,
      agentId: t.agent.id,
    });
  }
  const channels: GoToRow[] = groups
    .filter((g) => !g.locations.some((l) => isAssistant({ repo_path: l.path })))
    .map((g) => ({
      id: `channel:${g.key}`,
      kind: "project",
      name: g.name,
      needsYou: false,
      isNew: false,
      machine: g.locations.length === 1 ? g.locations[0].hostName : null,
      recentAt: latest.get(g.key) ?? 0,
      extra: [g.detail],
      // A folder path says nothing a row can fit: only a repo's name shows.
      detail: g.key.startsWith("local:") ? "" : g.detail,
      group: g,
    }));
  return [...channels, ...threads];
}

/** The sheet's sections. With no text: what needs you, what's new, the
 *  latest channels, then recent threads. With text: the channels that
 *  match, then the tasks and threads, each best first. */
export function goToSections(query: string, rows: readonly GoToRow[]): GoToSection[] {
  const ranked = rank(query, rows);
  const channels = ranked.filter((r) => r.kind === "project");
  const threads = ranked.filter((r) => r.kind === "thread");
  const out: GoToSection[] = query.trim()
    ? [
        { title: "Channels", rows: channels.slice(0, FOUND_MAX) },
        { title: "Tasks and threads", rows: threads.slice(0, FOUND_MAX) },
      ]
    : [
        { title: "Needs you", rows: threads.filter((r) => r.needsYou) },
        { title: "New", rows: threads.filter((r) => !r.needsYou && r.isNew) },
        { title: "Channels", rows: channels.slice(0, RECENT_CHANNELS) },
        { title: "Recent", rows: threads.filter((r) => !r.needsYou && !r.isNew).slice(0, RECENT_THREADS) },
      ];
  return out.filter((s) => s.rows.length);
}

// ---- Next needing you -------------------------------------------------------

/** The threads you've hopped past with Next this run, by threadKey: Next
 *  doesn't offer them again, so the count goes down as you go. A thread
 *  opened any other way starts a new run. */
const passed = new Set<string>();
export const hopFrom = (key: string) => void passed.add(key);
export const newRun = () => passed.clear();
export const hopped = (): ReadonlySet<string> => passed;

/** In thread `current`: the threads still to go that wait on you, in Ready
 *  for you's order going round from this one (the shared nextWaiting), and
 *  the next of them. */
export function nextNeeding(tasks: readonly Task[], current: string, past: ReadonlySet<string> = passed): { count: number; next: Task | null } {
  const queue = byState(tasks)
    .ready.filter(needsYou)
    .filter((t) => t.key === current || !past.has(t.key))
    .map((t) => ({ id: t.key, t }));
  return { count: queue.filter((q) => q.id !== current).length, next: nextWaiting(queue, current)?.t ?? null };
}
