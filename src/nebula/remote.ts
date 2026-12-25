// One list across machines (S44): the Mac app keeps the projects, checkouts,
// threads and shells of each other machine (pc) in the same store as its own,
// and remembers which machine each is on (`machineOf`, by id; nothing there
// means this Mac). It's the app's own note, not nebula's: the daemons don't
// know about each other, so the protocol stays as it is.
//
// The pure part, kept apart so tests can load it without the store.
import { isChats } from "./chats.ts";
import type { Agent, Project, TerminalTab, Worktree } from "./types";

export type Tables = {
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
  terminals: Record<string, TerminalTab>;
  /** The machine each thing is on, by id, when it isn't this Mac. */
  machineOf: Record<string, string>;
};

export type Snapshot = { projects: Project[]; worktrees: Worktree[]; agents: Agent[]; terminals: TerminalTab[] };

/** A machine's connection, as the list shows it. */
export interface HubLink {
  url: string;
  state: "connecting" | "connected" | "unreachable";
  /** When it was last lost (ms), while it's unreachable. */
  since: number | null;
  reason: string | null;
  /** Whether its threads have landed at least once. */
  loaded: boolean;
}

const TABLES = ["projects", "worktrees", "agents", "terminals"] as const;

/** The tables with `machine`'s Snapshot in place of what was there from it
 *  (null: this Mac's own), leaving every other machine's things as they are. */
export function placeSnapshot(s: Tables, machine: string | null, snap: Snapshot): Tables {
  const mine = (id: string) => (s.machineOf[id] ?? null) === machine;
  const machineOf = Object.fromEntries(Object.entries(s.machineOf).filter(([id]) => !mine(id)));
  const out = { machineOf } as Tables;
  for (const t of TABLES) {
    const kept = Object.fromEntries(Object.entries(s[t]).filter(([id]) => !mine(id)));
    for (const row of snap[t]) {
      kept[row.id] = row;
      if (machine) machineOf[row.id] = machine;
      else delete machineOf[row.id];
    }
    (out as Record<string, unknown>)[t] = kept;
  }
  return out;
}

/** `machineOf` with `id` placed on `machine` (null: this Mac). */
export function placed(machineOf: Record<string, string>, id: string, machine: string | null): Record<string, string> {
  if ((machineOf[id] ?? null) === machine) return machineOf;
  const next = { ...machineOf };
  if (machine) next[id] = machine;
  else delete next[id];
  return next;
}

/** The machine a thread (or anything else by id) is on; null for this Mac. */
export const machineOf = (s: Pick<Tables, "machineOf">, id: string | null | undefined): string | null =>
  (id && s.machineOf[id]) || null;

/** The rows that are this Mac's own: what its disk, Finder and folder
 *  checks can speak for. */
export const onThisMac = <T extends { id: string }>(rows: T[], s: Pick<Tables, "machineOf">): T[] =>
  rows.filter((r) => !s.machineOf[r.id]);

/** The folder name a project's repo has, which twins share: a project cloned
 *  on both machines is the same one to the list. */
export function repoKey(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
}

/** Each project's GitHub repo, `owner/repo` in lower case, by its id, where
 *  its machine could say (repoIds.ts). gh follows a rename, so a checkout
 *  whose origin still has a repo's old name gives the new one. */
export type RepoOf = Record<string, string>;

/** Whether two projects are copies of one repo: the same folder name, or
 *  the same GitHub repo when both are known (a folder named before a rename). */
export function sameRepo(repoOf: RepoOf | undefined, a: Pick<Project, "id" | "repo_path">, b: Pick<Project, "id" | "repo_path">): boolean {
  if (repoKey(a.repo_path) === repoKey(b.repo_path)) return true;
  const ra = repoOf?.[a.id];
  return !!ra && ra === repoOf?.[b.id];
}

/** Each other machine's project that this Mac has too (same repo folder
 *  name, else same GitHub repo), by its id, to the id of this Mac's: the list
 *  shows one project with both machines' threads under it. Two of pc's with
 *  the same name as one here both join it. The chats' folder (chats.ts) is
 *  no repo: one called chats elsewhere isn't a copy of it. */
export function twins(s: Pick<Tables, "projects" | "machineOf"> & { repoOf?: RepoOf }): Map<string, string> {
  const here = new Map<string, string>();
  const byRepo = new Map<string, string>();
  for (const p of Object.values(s.projects)) {
    if (s.machineOf[p.id] || isChats(p)) continue;
    here.set(repoKey(p.repo_path), p.id);
    const repo = s.repoOf?.[p.id];
    if (repo) byRepo.set(repo, p.id);
  }
  const out = new Map<string, string>();
  for (const p of Object.values(s.projects)) {
    if (!s.machineOf[p.id] || isChats(p)) continue;
    const repo = s.repoOf?.[p.id];
    const twin = here.get(repoKey(p.repo_path)) ?? (repo ? byRepo.get(repo) : undefined);
    if (twin) out.set(p.id, twin);
  }
  return out;
}

/** The projects whose GitHub repo is worth asking for: while another
 *  machine is in the list, each one no other machine has a folder of the same
 *  name for (a pair by name needs nothing more). */
export function unpairedByName(s: Pick<Tables, "projects" | "machineOf">): Project[] {
  const rows = Object.values(s.projects).filter((p) => !isChats(p));
  if (!rows.some((p) => s.machineOf[p.id])) return [];
  const on = new Map<string, Set<string>>();
  for (const p of rows) {
    const key = repoKey(p.repo_path);
    on.set(key, (on.get(key) ?? new Set()).add(s.machineOf[p.id] ?? ""));
  }
  return rows.filter((p) => on.get(repoKey(p.repo_path))!.size < 2);
}

/** What a machine filter keeps: "here" is this Mac, a name that machine,
 *  null everything. */
export function onMachine(filter: string | null, machine: string | null): boolean {
  if (!filter) return true;
  return filter === HERE ? machine === null : machine === filter;
}

/** The filter value for this Mac. */
export const HERE = "here";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "pc unreachable since 14:02": the time it was lost, and its day when
 *  that wasn't today. */
export function unreachableText(name: string, link: Pick<HubLink, "since"> | undefined, now = Date.now()): string {
  if (!link?.since) return `${name} unreachable`;
  const at = new Date(link.since);
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const sameDay = new Date(now).toDateString() === at.toDateString();
  return `${name} unreachable since ${sameDay ? time : `${MONTHS[at.getMonth()]} ${at.getDate()}, ${time}`}`;
}

/** Whether a machine's things look greyed: it's another machine, and its
 *  connection isn't up (lost, or coming back). */
export function offline(hubs: Record<string, HubLink>, machine: string | null): boolean {
  return !!machine && hubs[machine]?.state !== "connected";
}
