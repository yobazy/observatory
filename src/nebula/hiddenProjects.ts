// Projects hidden from the list without removing them, as Orca's hidden
// projects are: kept in the desktop prefs by repo path, with when each was
// hidden. A hidden project leaves the sidebar and ⌘1–9 and waits under
// "Hidden (N)" at the list's foot; its threads still reach the Inbox,
// Decisions and notifications, which never read this. Pure, so its tests
// run under Node.
import { layout, type FolderPrefs } from "./folders.ts";
import type { PriorityPrefs } from "./priority.ts";

export interface HiddenPrefs {
  /** Projects hidden from the list, by repo path: when each was hidden (ms). */
  hiddenProjects?: Record<string, number>;
}

interface Listed {
  repo_path: string;
  name: string;
}

export const isHidden = (prefs: HiddenPrefs, repo: string): boolean => prefs.hiddenProjects?.[repo] !== undefined;

/** `prefs` with `repo` hidden (at `at`) or shown again. */
export function withHidden<P extends HiddenPrefs>(prefs: P, repo: string, hidden: boolean, at: number): P {
  const hiddenProjects = { ...prefs.hiddenProjects };
  if (hidden) hiddenProjects[repo] = at;
  else delete hiddenProjects[repo];
  return { ...prefs, hiddenProjects };
}

/** The sidebar's list from the projects in its order: what shows, laid out
 *  in folders (folders.ts); the order ⌘1–9 count in, which skips a folded
 *  folder's projects; and the hidden ones, the last hidden first. */
export function sidebarList<P extends Listed>(
  projects: P[],
  prefs: HiddenPrefs & FolderPrefs & PriorityPrefs,
): { shown: P[]; grouped: ReturnType<typeof layout<P>>; keyed: P[]; hidden: P[] } {
  const shown = projects.filter((p) => !isHidden(prefs, p.repo_path));
  const grouped = layout(shown, prefs);
  const keyed = [...grouped.folders.flatMap((g) => (g.folder.collapsed ? [] : g.projects)), ...grouped.loose];
  const at = (p: P) => prefs.hiddenProjects?.[p.repo_path] ?? 0;
  const hidden = projects.filter((p) => isHidden(prefs, p.repo_path)).sort((a, b) => at(b) - at(a) || a.name.localeCompare(b.name));
  return { shown, grouped, keyed, hidden };
}
