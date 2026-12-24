// The home screen's lists, worked out from the World: what needs you first,
// then each project with its threads in the desktop's order (threadOrder.ts,
// shared). A search narrows both. And (S148) each machine's failing n8n
// pipelines, which need you beside them: the shared pipelineFailures.ts
// rule over the machine's `n8n_snapshot`, less what it has dismissed
// (`n8n_dismissed`). Pure, so its tests run under Node.
import { withoutAddedLine } from "@shared/nebula/addedLines";
import type { Agent, AgentStatus, Project, Worktree } from "@shared/nebula/types";
import { threadOrder } from "@shared/nebula/threadOrder";
import { byPriority, rank } from "@shared/nebula/priority";
import type { World } from "./reducer";
import type { RosterLead, TopLeadPref } from "./leads";
import type { Idea } from "@shared/nebula/ideaList";
import type { AssistantStatus } from "./assistantStatus";
import { needsYou as failingPipelines, sinceFor, timesWords, type Dismissed, type PipelineFailure } from "@shared/nebula/pipelineFailures";
import type { N8nInstance, N8nSnapshot } from "@shared/nebula/n8nTypes";

/** The desktop's own ordering prefs (read_desktop_prefs): priorities set on
 *  the Mac apply here too. */
export interface Prefs {
  taskPriorities?: Record<string, string>;
  projectPriorities?: Record<string, string>;
  /** Quick commands (quickCommands.ts reads them). */
  quickCommands?: unknown;
  /** Icons picked for projects, by repo path (an emoji, or an image as a
   *  data URL). */
  projectIcons?: Record<string, { kind: "emoji" | "image"; value: string }>;
  /** Colours picked for projects, by repo path. */
  projectColors?: Record<string, string>;
  /** The top lead (S77): its thread is the "All projects" chat. */
  topLead?: TopLeadPref | null;
  /** The machine's leads (`lead_roster`), for the project chats. */
  leadRoster?: RosterLead[];
  /** Where Add clones and creates new projects (the desktop's S88 setting). */
  projectsFolder?: string;
  /** Its Ideas and each project's Reach (S86), for Tasks' Up next (S96). */
  ideas?: Idea[];
  projectReach?: Record<string, number>;
  /** What its serve says of the assistant (S97); null from an older one. */
  assistant?: AssistantStatus | null;
}

export interface ThreadRow {
  agent: Agent;
  project: Project | null;
  worktree: Worktree | null;
}

export interface ProjectSection {
  project: Project;
  threads: ThreadRow[];
  /** How many of them need you, for the section's badge. */
  waiting: number;
}

export interface Home {
  needsYou: ThreadRow[];
  projects: ProjectSection[];
  /** Threads shown, across both lists' sources. */
  total: number;
}

/** Waiting on you: a question, a permission prompt, a menu. */
export const needsYou = (a: Pick<Agent, "status" | "archived">) => !a.archived && a.status === "needs_feedback";

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Whether every word of `query` is in the thread's name, project, branch or
 *  latest prompt. */
export function matches(row: ThreadRow, query: string): boolean {
  const ws = words(query);
  if (!ws.length) return true;
  const last = withoutAddedLine(row.agent.recent_prompts[row.agent.recent_prompts.length - 1]?.text ?? "");
  const hay = [row.agent.name, row.project?.name, row.worktree?.branch, last].filter(Boolean).join(" ").toLowerCase();
  return ws.every((w) => hay.includes(w));
}

/** `hide`: the leads' threads, which are their projects' chats (S77), not
 *  threads, as on the desktop. */
export function buildHome(w: World, prefs: Prefs = {}, query = "", hide: ReadonlySet<string> = new Set()): Home {
  const rowOf = (agent: Agent): ThreadRow => {
    const worktree = w.worktrees[agent.worktree_id] ?? null;
    return { agent, worktree, project: worktree ? (w.projects[worktree.project_id] ?? null) : null };
  };
  const live = Object.values(w.agents).filter((a) => !a.archived && !hide.has(a.id));
  const rows = live.map(rowOf).filter((r) => matches(r, query));
  const needs = rows
    .filter((r) => needsYou(r.agent))
    .sort(
      (a, b) =>
        rank(prefs.taskPriorities?.[a.agent.id]) - rank(prefs.taskPriorities?.[b.agent.id]) ||
        b.agent.status_changed_at - a.agent.status_changed_at,
    );
  const inProject = new Map<string, ThreadRow[]>();
  for (const r of rows) {
    if (!r.project) continue;
    const list = inProject.get(r.project.id) ?? [];
    list.push(r);
    inProject.set(r.project.id, list);
  }
  const projects = byPriority(
    Object.values(w.projects).sort((a, b) => a.sort_order - b.sort_order),
    (p) => prefs.projectPriorities?.[p.repo_path],
  )
    .map((project) => {
      const list = inProject.get(project.id) ?? [];
      const ordered = threadOrder(
        list.map((r) => r.agent),
        prefs.taskPriorities,
      ).map((a) => list.find((r) => r.agent.id === a.id)!);
      return { project, threads: ordered, waiting: ordered.filter((r) => needsYou(r.agent)).length };
    })
    // While searching, only projects with a match; otherwise every project,
    // so a new one is there to start a task in.
    .filter((s) => !query.trim() || s.threads.length > 0 || matchesProject(s.project, query));
  return { needsYou: needs, projects, total: rows.length };
}

const matchesProject = (p: Project, query: string) => words(query).every((w) => p.name.toLowerCase().includes(w));

/** What a status dot says, in words, for the row and for VoiceOver. */
export function statusWord(s: AgentStatus): string {
  switch (s) {
    case "needs_feedback":
      return "Needs you";
    case "running":
      return "Working";
    case "finished":
      return "Done";
    case "fresh":
      return "Starting";
    case "terminated":
      return "Ended";
    case "disconnected":
      return "Offline";
  }
}

/** A failing pipeline on a machine, as Next and Tasks list it. */
export interface PipelineRow {
  /** Unique across machines: `<host>/<workflow>`. */
  key: string;
  hostId: string;
  hostName: string;
  /** The machine's n8n instance, for its commands. */
  instanceId: string;
  /** Its address, for links into its editor. */
  base: string;
  failure: PipelineFailure;
}

/** What a machine's n8n came to on its last read. */
export interface MachinePipelines {
  hostId: string;
  hostName: string;
  instance: N8nInstance;
  snapshot: N8nSnapshot | null;
  dismissed: Dismissed;
}

/** The pipelines that need you, on every machine, newest failure first. */
export function pipelineRows(machines: readonly MachinePipelines[]): PipelineRow[] {
  return machines
    .flatMap((m) =>
      failingPipelines(m.snapshot, m.dismissed, sinceFor(m.instance.addedAt)).map((failure) => ({
        key: `${m.hostId}/${failure.workflowId}`,
        hostId: m.hostId,
        hostName: m.hostName,
        instanceId: m.instance.id,
        base: m.instance.baseUrl,
        failure,
      })),
    )
    .sort((a, b) => b.failure.at - a.failure.at);
}

/** A row in a line: "Pipeline · Ingest failed ×3 · Fetch feed". */
export function pipelineLine(f: PipelineFailure): string {
  return [`Pipeline · ${f.name} ${timesWords(f)}`, f.node].filter(Boolean).join(" · ");
}
