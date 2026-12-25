// What the sidebar's filter finds, as rows of projects: every project the
// words name, best match first, then the projects holding a thread they
// found, each with its found threads. Pure, so its tests run under Node.
import { cleanTag, type FolderPrefs } from "./folders.ts";

interface Named {
  id: string;
  name: string;
  repo_path: string;
}

/** Whether the filter holds words, not a "#tag" (the project list's own). */
export const isWords = (query: string): boolean => !!query.trim() && !query.trim().startsWith("#");

/** Every folder is under home, so its name there would match them all. */
const inHome = (path: string) => path.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, "");

/** How well a name answers `q` (lower case): it starts with it, a word in it
 *  does, or it's inside one; null when it isn't there. */
function nameTier(name: string, q: string): number | null {
  const n = name.toLowerCase();
  const at = n.indexOf(q);
  if (at < 0) return null;
  if (at === 0) return 0;
  for (let i = at; i >= 0; i = n.indexOf(q, i + 1)) if (!/[\p{L}\p{N}]/u.test(n[i - 1])) return 1;
  return 2;
}

/** The projects words find: by a name of theirs (`namesOf`: its alias, the
 *  daemon's name for it, its twins' on other machines), the best match
 *  first, then by folder, tag or path. Within one kind of match they keep
 *  the order they came in. */
export function projectsNamed<P extends Named>(projects: readonly P[], query: string, prefs: FolderPrefs, namesOf: (p: P) => string[]): P[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const folderOf = new Map<string, string>();
  for (const f of prefs.projectFolders ?? []) for (const repo of f.projects) if (!folderOf.has(repo)) folderOf.set(repo, f.name);
  const tiers: P[][] = [[], [], [], []];
  for (const p of projects) {
    const named = namesOf(p).map((n) => nameTier(n, q)).filter((t): t is number => t !== null);
    if (named.length) tiers[Math.min(...named)].push(p);
    else if ([folderOf.get(p.repo_path) ?? "", inHome(p.repo_path), ...(prefs.projectTags?.[p.repo_path] ?? []).map(cleanTag)].some((s) => s.toLowerCase().includes(q))) tiers[3].push(p);
  }
  return tiers.flat();
}

/** Found threads placed under their projects: `under` by project id, in the
 *  order found; `holding`, the listed projects that have one and aren't
 *  `named` already, the first found first; `loose`, those whose project
 *  isn't in the list. */
export function placeFound<P extends { id: string }, R>(
  listed: readonly P[],
  named: readonly P[],
  rows: readonly R[],
  projectOf: (r: R) => string | undefined,
): { holding: P[]; under: Map<string, R[]>; loose: R[] } {
  const byId = new Map(listed.map((p) => [p.id, p]));
  const above = new Set(named.map((p) => p.id));
  const under = new Map<string, R[]>();
  const holding: P[] = [];
  const loose: R[] = [];
  for (const r of rows) {
    const p = byId.get(projectOf(r) ?? "");
    if (!p) {
      loose.push(r);
      continue;
    }
    const got = under.get(p.id);
    if (got) got.push(r);
    else {
      under.set(p.id, [r]);
      if (!above.has(p.id)) holding.push(p);
    }
  }
  return { holding, under, loose };
}

/** What ↵ opens: the first project named, else the first thread found, in
 *  the order the list has them, whether or not its project is open. */
export function firstFound<P extends { id: string }, R>(named: readonly P[], placed: { holding: readonly P[]; under: ReadonlyMap<string, readonly R[]>; loose: readonly R[] }): { project: P } | { row: R } | null {
  if (named.length) return { project: named[0] };
  const row = placed.holding.length ? placed.under.get(placed.holding[0].id)?.[0] : placed.loose[0];
  return row === undefined ? null : { row };
}

/** Whether a line found for the words before still has the ones typed since:
 *  what may stay up until the search for them answers. */
export const stillSays = (hit: { before: string; matched: string; after: string }, query: string): boolean =>
  `${hit.before}${hit.matched}${hit.after}`.toLowerCase().includes(query.trim().toLowerCase());
