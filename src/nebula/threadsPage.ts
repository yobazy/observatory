// The Threads page (S123): every thread across projects and machines in one
// list, in tabs (Active, Needs you, Working, Done, Archived), sorted by one key
// and filtered to one project. Kept free of the app so its tests run under
// plain Node: ThreadsPage.tsx hands it the store's pieces.
import type { Agent } from "./types.ts";
import type { PrState } from "./prs.ts";
import { stateWord, type StateExtras, type StateKind } from "./statusShape.ts";
import { loudest } from "./standing.ts";
import { asOne, itemsOf, type AskFacts, type WorkGroup, type WorkItem } from "./workItems.ts";
import type { PipelineFailure } from "./pipelineFailures.ts";

export type ThreadsTab = "active" | "needs" | "working" | "done" | "archived";
export type ThreadsSort = "status" | "activity" | "name" | "project" | "branch" | "machine" | "pr";

export const TABS: { id: ThreadsTab; label: string; detail: string }[] = [
  { id: "active", label: "Active", detail: "Every thread that isn't archived" },
  { id: "needs", label: "Needs you", detail: "Waiting on your answer, stopped at a usage limit, and pipelines that failed" },
  { id: "working", label: "Working", detail: "Mid-turn right now" },
  { id: "done", label: "Done", detail: "Finished their turn, newest first" },
  { id: "archived", label: "Archived", detail: "Put away; their history is kept" },
];

export const SORTS: { id: ThreadsSort; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "activity", label: "Last activity" },
  { id: "name", label: "Name" },
  { id: "project", label: "Project" },
  { id: "branch", label: "Branch" },
  { id: "machine", label: "Machine" },
  { id: "pr", label: "Pull request" },
];

export const DEFAULT_TAB: ThreadsTab = "active";
export const DEFAULT_SORT: ThreadsSort = "activity";

/** What the page reads: the store's pieces it needs. */
export interface PageStore {
  /** Every thread, archived ones too, leads left out (threadAgents). */
  threads: Agent[];
  worktrees: Record<string, { project_id: string; branch: string }>;
  /** What a checkout is called when that isn't its branch (copies.ts). */
  nameOf?: (worktree: string) => string;
  projects: Record<string, { id: string; name: string }>;
  /** The machine each thread is on, by id, when it isn't this Mac. */
  machineOf: Record<string, string>;
  /** The pull request on each checkout's branch, by worktree id. */
  prs: Record<string, PrState>;
  /** Another machine's project this Mac has too, to this Mac's (projectTwins):
   *  its threads are listed under this Mac's. */
  twins?: Map<string, string>;
  /** What the state word needs from outside the store: statusReason() and
   *  the ✅ verdict. */
  extras?: (a: Agent) => Pick<StateExtras, "reason" | "safe" | "standing">;
  /** n8n workflows whose last run failed (pipelineFailures.ts, S146): they
   *  need you too, in no project. */
  pipelines?: PipelineFailure[];
  /** Which threads are one piece of work (workItems.ts, S161): one row each,
   *  and one in the counts. Without it, each thread is its own. */
  groups?: ReadonlyMap<string, WorkGroup>;
  asks?: AskFacts;
}

export interface ThreadRow {
  /** Its builder, with the status that speaks for the work (asOne). */
  agent: Agent;
  item: WorkItem<Agent>;
  /** The thread whose label the row says: one with a question or at a limit first. */
  says: Agent;
  /** Its state word (statusShape.ts stateWord). */
  kind: StateKind;
  word: string;
  /** The project it's listed under, and its name. */
  projectId: string | null;
  projectName: string;
  branch: string;
  /** Another machine's name; null on this Mac. */
  machine: string | null;
  pr: { number: number; state: "open" | "draft" | "merged" | "closed"; url: string } | null;
  /** Its last activity, ms: when it was archived, for an archived thread. */
  at: number;
}

export interface ThreadsFilter {
  /** One project's id (this Mac's, for a project on two machines), or null for every project. */
  project: string | null;
}

/** Which tab a row belongs in, besides Active: by its state word where that
 *  says it needs you or can't go on, so no tab says Done of one that does. */
function inTab({ agent: a, kind }: Pick<ThreadRow, "agent" | "kind">, tab: ThreadsTab): boolean {
  if (tab === "archived") return a.archived;
  if (a.archived) return false;
  const stopped = a.status === "needs_feedback" || kind === "needs" || kind === "limit";
  if (tab === "needs") return stopped;
  if (tab === "working") return a.status === "running" && !stopped;
  if (tab === "done") return a.status === "finished" && !stopped;
  return true;
}

function rowOf(s: PageStore, item: WorkItem<Agent>): ThreadRow {
  const a = asOne(item);
  const wt = s.worktrees[a.worktree_id];
  const own = wt?.project_id ?? null;
  const projectId = own ? (s.twins?.get(own) ?? own) : null;
  const found = s.prs[a.worktree_id];
  const pr = found?.kind === "found" ? { number: found.pr.number, state: found.pr.state, url: found.pr.url } : null;
  const says = (item.threads.length > 1 && loudest(item.threads, (t) => s.extras?.(t).standing)) || item.speaks;
  const { kind, text } = stateWord(a, { ...s.extras?.(says), pr: pr?.state ?? null });
  return {
    agent: a,
    item,
    says,
    kind,
    word: text,
    projectId,
    projectName: (projectId && s.projects[projectId]?.name) || "",
    branch: wt ? (s.nameOf?.(a.worktree_id) ?? wt.branch) : "",
    machine: s.machineOf[a.id] || s.machineOf[a.worktree_id] || null,
    pr,
    at: a.archived ? a.archived_at || a.status_changed_at : a.status_changed_at,
  };
}

/** Status, most pressing first: waiting on you, then gone wrong, then busy,
 *  then what's left to look at, then what's at rest. */
const KIND_ORDER: StateKind[] = ["needs", "limit", "failed", "working", "review", "new", "offline", "done"];
const PR_ORDER = ["open", "draft", "merged", "closed"];
const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
const newest = (a: ThreadRow, b: ThreadRow) => b.at - a.at || text(a.agent.name, b.agent.name);

const BY: Record<ThreadsSort, (a: ThreadRow, b: ThreadRow) => number> = {
  status: (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  activity: () => 0,
  name: (a, b) => text(a.agent.name, b.agent.name),
  project: (a, b) => text(a.projectName, b.projectName),
  branch: (a, b) => text(a.branch, b.branch),
  // This Mac's first (no name), then each machine by name.
  machine: (a, b) => text(a.machine ?? "", b.machine ?? ""),
  // Open pull requests first, then drafts, merged, closed, none; newest number first.
  pr: (a, b) =>
    (a.pr ? PR_ORDER.indexOf(a.pr.state) : PR_ORDER.length) - (b.pr ? PR_ORDER.indexOf(b.pr.state) : PR_ORDER.length) ||
    (b.pr?.number ?? 0) - (a.pr?.number ?? 0),
};

function matching(s: PageStore, filter: ThreadsFilter): ThreadRow[] {
  // What was put away is listed apart from what's open, though it's of the same work.
  const items = [false, true].flatMap((away) => itemsOf(s.threads.filter((a) => a.archived === away), s.groups ?? new Map(), s.asks));
  return items.map((i) => rowOf(s, i)).filter((r) => !filter.project || r.projectId === filter.project);
}

/** A tab's rows: those waiting on you first, then the rest, each part in the
 *  sort's order, ties newest first. */
export function rows(s: PageStore, tab: ThreadsTab, sort: ThreadsSort, filter: ThreadsFilter): ThreadRow[] {
  const by = BY[sort];
  return matching(s, filter)
    .filter((r) => inTab(r, tab))
    .sort((a, b) => Number(b.kind === "needs") - Number(a.kind === "needs") || by(a, b) || newest(a, b));
}

/** How many threads each tab holds, under the same filter. Needs you counts
 *  the failing pipelines too, when no project is picked (they're in none). */
export function counts(s: PageStore, filter: ThreadsFilter): Record<ThreadsTab, number> {
  const all = matching(s, filter);
  const out = {} as Record<ThreadsTab, number>;
  for (const { id } of TABS) out[id] = all.filter((r) => inTab(r, id)).length;
  out.needs += pipelinesShown(s, filter).length;
  return out;
}

/** The failing pipelines the Needs you tab lists above its threads. */
export function pipelinesShown(s: PageStore, filter: ThreadsFilter): PipelineFailure[] {
  return filter.project ? [] : (s.pipelines ?? []);
}

export interface ThreadGroup {
  id: "needs" | "earlier";
  title: string;
  rows: ThreadRow[];
}

/** A tab's rows in its groups: Needs you, then Earlier. A tab with only one
 *  kind is one group. */
export function groups(list: ThreadRow[]): ThreadGroup[] {
  const needs = list.filter((r) => r.kind === "needs");
  const rest = list.filter((r) => r.kind !== "needs");
  const out: ThreadGroup[] = [];
  if (needs.length) out.push({ id: "needs", title: "Needs you", rows: needs });
  if (rest.length) out.push({ id: "earlier", title: "Earlier", rows: rest });
  return out;
}

/** The projects the filter menu offers: those with a thread, by name. */
export function projectChoices(s: PageStore): { id: string; name: string; count: number }[] {
  const n = new Map<string, number>();
  for (const r of matching(s, { project: null })) if (r.projectId) n.set(r.projectId, (n.get(r.projectId) ?? 0) + 1);
  return [...n]
    .map(([id, count]) => ({ id, name: s.projects[id]?.name ?? id, count }))
    .sort((a, b) => text(a.name, b.name));
}

/** The tab and sort the page opens with: the last used, read back. */
export function readPagePrefs(raw: string | null): { tab: ThreadsTab; sort: ThreadsSort } {
  let v: Record<string, unknown> = {};
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") v = parsed;
  } catch {
    // A broken record is no record.
  }
  const tab = TABS.find((t) => t.id === v.tab)?.id ?? DEFAULT_TAB;
  const sort = SORTS.find((t) => t.id === v.sort)?.id ?? DEFAULT_SORT;
  return { tab, sort };
}

export const writePagePrefs = (p: { tab: ThreadsTab; sort: ThreadsSort }): string => JSON.stringify({ tab: p.tab, sort: p.sort });
