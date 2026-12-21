// Where a new task runs (S44): New task's Run on picker, This Mac or another
// machine in Settings › Machines (pc). A project cloned on both is one
// project in the list (remote.ts `twins`); here it's split back into the
// project on each machine, so the task's checkout, and the request that
// makes it, are that machine's (remoteRoute.ts sends them over its
// connection). After Orca's run target picker (MIT, Copyright (c) 2026
// Lovecast Inc.: src/renderer/src/components/new-workspace/run-target/),
// where a host that can't run yet shows with its state and a Connect, and a
// project a host lacks offers to set it up there.
//
// The pure part, kept apart so tests can load it without the store.
import { HERE, repoKey, sameRepo, type HubLink, type RepoOf, type Tables } from "./remote.ts";

export interface RunOnPrefs {
  /** Where each project's last new task ran, by its repo folder's name
   *  (remote.ts `repoKey`, which twins share): HERE or a machine's name. */
  lastMachine?: Record<string, string>;
  /** Where a project's first task runs: HERE, a machine's name, or unset
   *  for the first other machine, when it's connected. */
  newTasksRunOn?: string;
  /** Projects (by repo folder name) already offered push after turn. */
  pushHintShown?: string[];
}

/** One machine in the picker. */
export interface RunOnChoice {
  /** null: this Mac. */
  machine: string | null;
  label: string;
  /** Whether a task can be started there now: this Mac always, another
   *  machine while its connection is up. */
  ready: boolean;
  /** The project there, or null when it isn't set up on that machine. */
  projectId: string | null;
}

type Known = Pick<Tables, "projects" | "machineOf"> & { hubs: Record<string, HubLink>; repoOf?: RepoOf };

const machineOfId = (s: Pick<Tables, "machineOf">, id: string) => s.machineOf[id] ?? null;

/** The project the list shows as `listedId` on `machine` (null: this Mac):
 *  itself when it's there, else the one there with the same repo folder
 *  name or GitHub repo, else null. */
export function projectOn(
  s: Pick<Tables, "projects" | "machineOf"> & { repoOf?: RepoOf },
  listedId: string,
  machine: string | null,
): string | null {
  const listed = s.projects[listedId];
  if (!listed) return null;
  if (machineOfId(s, listedId) === machine) return listedId;
  const there = Object.values(s.projects).filter((p) => machineOfId(s, p.id) === machine && sameRepo(s.repoOf, p, listed));
  // A folder of the same name first, then by the machine's own order.
  const named = (p: { repo_path: string }) => Number(repoKey(p.repo_path) !== repoKey(listed.repo_path));
  return there.sort((a, b) => named(a) - named(b) || a.sort_order - b.sort_order)[0]?.id ?? null;
}

/** This Mac, then each other machine, with the project on each. */
export function runOnChoices(s: Known, listedId: string, machines: string[]): RunOnChoice[] {
  return [
    { machine: null, label: "This Mac", ready: true, projectId: projectOn(s, listedId, null) },
    ...machines.map((m) => ({
      machine: m,
      label: m,
      ready: s.hubs[m]?.state === "connected",
      projectId: projectOn(s, listedId, m),
    })),
  ];
}

const asPref = (machine: string | null) => machine ?? HERE;
const fromPref = (pref: string) => (pref === HERE ? null : pref);

export interface DefaultMachine {
  machine: string | null;
  /** The machine it would have been, had it been reachable: the project
   *  ran there last, or Settings sends new tasks there. */
  wanted: string | null;
}

/** Where a new task in the project starts: where its last one ran, else
 *  Settings' "New tasks run on" (unset: the first other machine), else the
 *  first machine that has the project, this Mac first. A machine that's out
 *  of reach, or doesn't have the project, is passed over. */
export function defaultMachine(prefs: RunOnPrefs, repoPath: string, choices: RunOnChoice[]): DefaultMachine {
  const usable = (c: RunOnChoice | undefined) => !!c && c.ready && !!c.projectId;
  const find = (m: string | null) => choices.find((c) => c.machine === m);
  let wanted: string | null = null;
  const consider = (c: RunOnChoice | undefined): boolean => {
    if (usable(c)) return true;
    // Out of reach but the project is there: say so, rather than quietly
    // starting it somewhere else.
    if (c && c.projectId && !c.ready && wanted === null) wanted = c.machine;
    return false;
  };

  const last = prefs.lastMachine?.[repoKey(repoPath)];
  if (last !== undefined) {
    const c = find(fromPref(last));
    if (consider(c)) return { machine: c!.machine, wanted: null };
  }
  const setting = prefs.newTasksRunOn;
  const preferred = setting === undefined || setting === "" ? choices.find((c) => c.machine !== null) : find(fromPref(setting));
  if (consider(preferred)) return { machine: preferred!.machine, wanted: wanted === preferred!.machine ? null : wanted };
  const any = choices.find(usable) ?? choices.find((c) => c.projectId) ?? choices[0];
  return { machine: any?.machine ?? null, wanted: wanted === any?.machine ? null : wanted };
}

/** The prefs change that remembers where the project's task started. */
export function rememberMachine(prefs: RunOnPrefs, repoPath: string, machine: string | null): Pick<RunOnPrefs, "lastMachine"> | null {
  const key = repoKey(repoPath);
  if (!key || prefs.lastMachine?.[key] === asPref(machine)) return null;
  return { lastMachine: { ...prefs.lastMachine, [key]: asPref(machine) } };
}

/** The repo's folder name, as it's written. */
export const folderName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

const parentOf = (path: string) => path.replace(/\/+$/, "").replace(/\/[^/]*$/, "");

/** Where a clone on another machine goes: beside most of that machine's
 *  projects, else in its home folder. Null when neither is known. */
export function cloneFolder(theirRepos: string[], home: string | null, name: string): string | null {
  const counts = new Map<string, number>();
  for (const p of theirRepos) {
    const parent = parentOf(p);
    if (parent) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? home?.replace(/\/+$/, "");
  return best && name ? `${best}/${name}` : null;
}

/** What another machine can clone the project from: its origin, when that's
 *  an address (`https://…`, `ssh://…`, `git@host:path`) rather than a folder
 *  only its own machine has. Null when there's nothing to clone from. */
export function cloneFrom(origin: string | null | undefined): string | null {
  const o = origin?.trim();
  if (!o || o.startsWith("-")) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(o)) return /^file:/i.test(o) ? null : o;
  return /^[^/:\s]+:[^/]/.test(o) && !/^[A-Za-z]:[\\/]/.test(o) ? o : null;
}

/** The origin as a person reads it: host and path, no scheme, user or .git. */
export function originLabel(url: string): string {
  return url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^([^/:]+):(?!\d)/, "$1/")
    .replace(/\.git\/?$/, "");
}

/** Whether to suggest push after turn: the project is on more than one
 *  machine, one of its cards has it off, and it wasn't suggested before. */
export function suggestPush(
  cards: Record<string, { pushAfterTurn: boolean } | undefined>,
  projectIds: (string | null)[],
  prefs: RunOnPrefs,
  repoPath: string,
): boolean {
  const ids = projectIds.filter((id): id is string => !!id);
  if (ids.length < 2 || prefs.pushHintShown?.includes(repoKey(repoPath))) return false;
  return ids.some((id) => !cards[id]?.pushAfterTurn);
}

/** The prefs change that notes the suggestion was made. */
export function pushHintSeen(prefs: RunOnPrefs, repoPath: string): Pick<RunOnPrefs, "pushHintShown"> | null {
  const key = repoKey(repoPath);
  if (!key || prefs.pushHintShown?.includes(key)) return null;
  return { pushHintShown: [...(prefs.pushHintShown ?? []), key] };
}
