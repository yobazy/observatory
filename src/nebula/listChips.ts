// The chips under the project filter: Pinned, Recent and Active each narrow
// the list to a few projects. The pure part, kept apart so tests can load it
// without the store.
import type { Project } from "./types";
import { recentProjects, type Visit } from "./recentList.ts";

export type ListChip = "pinned" | "recent" | "active";
export const LIST_CHIPS: ListChip[] = ["pinned", "recent", "active"];

/** How many projects Recent shows before "Show N more" (Group.tsx). */
export const RECENT_SHOWN = 5;

export type ChipInputs = {
  /** Pinned project ids (the river's pin). */
  pinned: string[];
  visits: Visit[];
  /** How many active threads each project has, by project id. */
  active: Record<string, number>;
  current: Project | undefined;
};

/** The projects a chip lists: pinned and active ones in the list's own
 *  order, recent ones newest first with the one you're in among them, every
 *  one remembered (the list shows the first few, then "Show N more"). */
export function chipProjects(chip: ListChip, projects: Project[], i: ChipInputs): Project[] {
  if (chip === "recent") return recentProjects(i.visits, projects, i.current, Infinity).map((r) => r.project);
  if (chip === "pinned") return projects.filter((p) => i.pinned.includes(p.id));
  return projects.filter((p) => (i.active[p.id] ?? 0) > 0);
}

/** A remembered chip, or none for anything else. */
export function parseChip(raw: string | null): ListChip | null {
  return (LIST_CHIPS as string[]).includes(raw ?? "") ? (raw as ListChip) : null;
}
