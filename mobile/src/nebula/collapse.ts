// Projects' collapsed sections and long lists (S75): which project groups
// are folded to their header, kept on the phone, and how many of an open
// one's threads show before "Show N more". A group is remembered by its key
// and by each of its places' own keys (`local:<host>:<project>`), so one
// folded before its origin was known (a local: key) stays folded once it
// groups by GitHub owner/repo. While searching every match shows. Pure, so
// its tests run under Node.
import type { ProjectGroup } from "./projectGroups";

/** How many threads an open project shows before "Show N more". */
export const FIRST_THREADS = 8;

/** The keys a group is remembered by: its own and its places'. */
export const keysOf = (g: Pick<ProjectGroup, "key" | "locations">) => [g.key, ...g.locations.map((l) => `local:${l.hostId}:${l.projectId}`)];

export const isCollapsed = (folded: ReadonlySet<string>, g: Pick<ProjectGroup, "key" | "locations">) => keysOf(g).some((k) => folded.has(k));

/** `folded` with `g` folded or opened (every key it's known by). */
export function setCollapsed(folded: ReadonlySet<string>, g: Pick<ProjectGroup, "key" | "locations">, collapse: boolean): Set<string> {
  const next = new Set(folded);
  for (const k of keysOf(g)) {
    if (collapse) next.add(k);
    else next.delete(k);
  }
  return next;
}

/** Every group folded, or none. */
export const setAll = (groups: Pick<ProjectGroup, "key" | "locations">[], collapse: boolean): Set<string> =>
  collapse ? new Set(groups.flatMap(keysOf)) : new Set();

/** The rows a section shows, and how many more it holds: none while folded
 *  (unless searching, which opens every match), the first FIRST_THREADS
 *  unless all were asked for. */
export function visibleRows<T>(rows: T[], o: { collapsed: boolean; searching: boolean; showAll: boolean }): { rows: T[]; more: number } {
  if (o.searching) return { rows, more: 0 };
  if (o.collapsed) return { rows: [], more: 0 };
  if (o.showAll || rows.length <= FIRST_THREADS) return { rows, more: 0 };
  return { rows: rows.slice(0, FIRST_THREADS), more: rows.length - FIRST_THREADS };
}

/** The stored set, or none for anything else. */
export function readFolded(raw: string | null): Set<string> {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}
