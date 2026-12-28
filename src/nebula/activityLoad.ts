// Who's using a machine (ActivityMachine.tsx): its threads, what else runs in
// its projects, and its other apps, as one list by what each takes of the
// whole machine, so a busy machine has a name to it wherever the load comes
// from. Every share is of all the cores, or all the memory: they add up to
// the machine's own meters. Pure, so its tests run under Node.
import type { Other, Proc } from "./activity";
import type { Tables } from "./remote";

export type Sort = "cpu" | "memory";
/** A thread or terminal; what no thread started in a project; an app. */
export type Kind = "session" | "project" | "app";

export interface LoadRow {
  key: string;
  kind: Kind;
  name: string;
  projectId?: string;
  worktreeId?: string;
  agentId?: string;
  /** The session's own process, which Pause and Stop act on. */
  root?: Proc;
  procs: Proc[];
  /** How many, for an app: its processes aren't told apart. */
  count: number;
  /** Percent of one core. */
  cpu: number;
  memory: number;
}

const total = (procs: Proc[]) => ({ cpu: procs.reduce((t, p) => t + p.cpu, 0), memory: procs.reduce((t, p) => t + p.memory, 0) });

/** One row for each thread or terminal with all it started, one for the rest
 *  of each project, one for each other app. */
export function loadRows(s: Tables, machine: string | null, processes: Proc[], others: Other[] | null): LoadRow[] {
  const byPath = new Map(Object.values(s.worktrees).filter((w) => (s.machineOf[w.id] ?? null) === machine).map((w) => [w.path, w]));
  const roots = new Map(processes.filter((p) => p.pid === p.sessionRoot).map((p) => [p.pid, p]));
  const lists = new Map<string, Proc[]>();
  for (const p of processes) {
    const wt = byPath.get(p.worktree);
    if (!wt) continue;
    const key = roots.has(p.sessionRoot ?? -1) ? `session:${p.sessionRoot}` : `project:${wt.project_id}`;
    lists.set(key, [...(lists.get(key) ?? []), p]);
  }
  const rows = [...lists].map(([key, procs]): LoadRow => {
    const base = { key, procs, count: procs.length, ...total(procs) };
    if (key.startsWith("project:")) {
      const projectId = key.slice("project:".length);
      return { ...base, kind: "project", projectId, name: s.projects[projectId]?.name ?? "Unknown project" };
    }
    const root = roots.get(procs[0].sessionRoot!)!;
    const agent = root.agentId ? s.agents[root.agentId] : undefined;
    const terminal = root.terminalId ? s.terminals[root.terminalId] : undefined;
    const wt = s.worktrees[agent?.worktree_id ?? terminal?.worktree_id ?? root.prewarm?.worktree ?? ""] ?? byPath.get(root.worktree)!;
    const name = agent?.name || terminal?.name || (root.prewarm ? "Ready for a new thread" : root.name);
    return { ...base, kind: "session", root, name, agentId: agent?.id, worktreeId: wt.id, projectId: wt.project_id };
  });
  const apps = (others ?? []).map((o): LoadRow => ({ ...o, key: `app:${o.name}`, kind: "app", procs: [] }));
  return [...rows, ...apps];
}

/** All there is of what's sorted by, in a row's own units: percent of one
 *  core, or bytes. Null when the machine's load couldn't be read. */
export function capacity(sort: Sort, load: { cpus: number; memory: { total: number } | null } | null | undefined): number | null {
  return (sort === "cpu" ? load && load.cpus * 100 : load?.memory?.total) || null;
}

/** The machine's bar: each row that's wide enough to see, then all the rest
 *  of what's in use together, as shares of the whole. A process's numbers
 *  and the machine's own are read a moment apart, and memory shared between
 *  processes counts in each, so the rows are drawn in to fit what's in use. */
export function segments(rows: LoadRow[], sort: Sort, all: number, used: number): { key: string; kind: Kind; share: number }[] {
  const sum = rows.reduce((t, r) => t + r[sort], 0) / all;
  const fit = sum > used ? used / sum : 1;
  const rank: Kind[] = ["session", "project", "app"];
  const shown = rows
    .map((r) => ({ key: r.key, kind: r.kind, share: (r[sort] / all) * fit }))
    .filter((x) => x.share >= 0.01)
    .sort((a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind) || b.share - a.share);
  const rest = used - shown.reduce((t, x) => t + x.share, 0);
  return rest >= 0.005 ? [...shown, { key: "rest", kind: "app", share: rest }] : shown;
}

/** What it takes to be listed, as a share of the machine; and to stay, so a
 *  thread near the line doesn't come and go with every read. */
const LISTED: Record<Sort, number> = { cpu: 0.02, memory: 0.02 };
const STAYS = 0.4;

/** The rows worth a line: the rest fold into one. A paused one always is,
 *  since only its Resume brings it back. */
export function loud(rows: LoadRow[], sort: Sort, all: number, was: ReadonlySet<string>): Set<string> {
  return new Set(
    rows
      .filter((r) => r.root?.paused || r.procs.some((p) => p.paused) || r[sort] / all >= LISTED[sort] * (was.has(r.key) ? STAYS : 1))
      .map((r) => r.key),
  );
}

/** A share as a percent: "18%", "0.4%" and "0%". */
export function shareText(share: number): string {
  const n = share * 100;
  if (n >= 9.95) return `${Math.round(n)}%`;
  return n < 0.05 ? "0%" : `${n.toFixed(1).replace(/\.0$/, "")}%`;
}
