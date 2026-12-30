// How the left side of the window is laid out, remembered per Mac:
// - "river": one column. Projects fold open in place to show their tasks.
// - "columns": the projects sidebar and the tasks column side by side.
// Either way the list beside the app rail shows one page at a time: Threads
// (the projects), Inbox (one feed of what needs you) or Chats (chats.ts).
import { useSyncExternalStore } from "react";

export type SidebarLayout = "river" | "columns";
export type ListPage = "threads" | "inbox" | "chats";
export type SidebarPrefs = {
  layout: SidebarLayout;
  /** What the list column shows: the rail's Threads, Inbox (⇧⌘S flips them) or Chats. */
  page: ListPage;
  /** Pinned projects, by id: kept open beside the one you're in, and listed under Pinned. */
  pinned: string[];
  /** Projects you folded shut, by id: they stay shut, pinned or the one you're in. */
  collapsed: string[];
  /** Projects you opened that would be shut otherwise (not pinned, not the
   *  one you're in): they stay open. */
  expanded: string[];
  /** The whole list of projects folded away, or open: as you left it. Unset,
   *  it goes by whether Recent has enough to go on (projectsShut). */
  projectsFolded?: boolean;
};

/** The rows Recent shows before "Show N more". */
export const RECENT_WORK = 6;
export const SIDEBAR_KEY = "observatory.sidebar.layout";
const DEFAULTS: SidebarPrefs = { layout: "river", page: "threads", pinned: [], collapsed: [], expanded: [] };

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : []);

/** Reads the saved record, keeping only what it understands: an old, broken
 *  or hand-edited value falls back field by field, never as a whole. */
export function parseSidebarPrefs(raw: string | null): SidebarPrefs {
  let v: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) v = parsed as Record<string, unknown>;
  } catch {
    // Unreadable: the defaults.
  }
  return {
    layout: v.layout === "columns" ? "columns" : "river",
    // Grouped by status, from before the rail, is the Inbox now.
    page: v.page === "chats" ? "chats" : v.page === "inbox" || (v.page === undefined && v.groupBy === "status") ? "inbox" : "threads",
    pinned: ids(v.pinned),
    // The one project folded by clicking it, from before every project
    // folded on its own, is that project folded.
    collapsed: Array.isArray(v.collapsed) ? ids(v.collapsed) : typeof v.folded === "string" ? [v.folded] : [],
    expanded: ids(v.expanded),
    ...(typeof v.projectsFolded === "boolean" && { projectsFolded: v.projectsFolded }),
  };
}

/** Whether the river's list of projects is folded away under Recent. Until you
 *  choose, it is once there's more recent work than Recent shows at first. */
export const projectsShut = (p: SidebarPrefs, recent: number): boolean => p.layout === "river" && (p.projectsFolded ?? recent > RECENT_WORK);

let current: SidebarPrefs | null = null;
const listeners = new Set<() => void>();

function read(): SidebarPrefs {
  if (current) return current;
  try {
    current = parseSidebarPrefs(localStorage.getItem(SIDEBAR_KEY));
  } catch {
    current = DEFAULTS;
  }
  return current;
}

export function getSidebarPrefs(): SidebarPrefs {
  return read();
}

export function setSidebarPrefs(change: Partial<SidebarPrefs> | ((p: SidebarPrefs) => Partial<SidebarPrefs>)) {
  const was = read();
  current = { ...was, ...(typeof change === "function" ? change(was) : change) };
  try {
    localStorage.setItem(SIDEBAR_KEY, JSON.stringify(current));
  } catch {
    // Remembering it is a nicety.
  }
  listeners.forEach((l) => l());
}

export function useSidebarPrefs(): SidebarPrefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    read,
  );
}

/** Pin a project, or unpin it: a pinned one stays open in the river and is
 *  listed under the Pinned chip. */
export function togglePinned(projectId: string) {
  setSidebarPrefs((p) => pinChange(p, projectId));
}

/** What pinning or unpinning a project changes: pinning opens it, folded
 *  before or not. */
export function pinChange(p: SidebarPrefs, projectId: string): Partial<SidebarPrefs> {
  if (p.pinned.includes(projectId)) return { pinned: p.pinned.filter((id) => id !== projectId) };
  return { pinned: [...p.pinned, projectId], collapsed: p.collapsed.filter((id) => id !== projectId) };
}

/** Whether a project shows its tasks in the river: shut if you folded it,
 *  open if you opened it; otherwise open while pinned or while you're in it. */
export function isOpen(p: SidebarPrefs, projectId: string, selected: string | null): boolean {
  if (p.collapsed.includes(projectId)) return false;
  if (p.expanded.includes(projectId)) return true;
  return p.pinned.includes(projectId) || projectId === selected;
}

const without = (list: string[], id: string) => list.filter((x) => x !== id);
const adding = (list: string[], id: string) => (list.includes(id) ? list : [...list, id]);

/** Fold a project shut or open it, remembered whether or not you're in it.
 *  An opened one that would be open anyway leaves nothing to remember. */
export function setOpen(p: SidebarPrefs, projectId: string, selected: string | null, open: boolean): Partial<SidebarPrefs> {
  if (!open) return { collapsed: adding(p.collapsed, projectId), expanded: without(p.expanded, projectId) };
  const byDefault = p.pinned.includes(projectId) || projectId === selected;
  return { collapsed: without(p.collapsed, projectId), expanded: byDefault ? without(p.expanded, projectId) : adding(p.expanded, projectId) };
}

/** Fold every one of `projectIds` shut, or open them all (⌥-click on a
 *  chevron, the project menu, ⌘K). */
export function setAllOpen(projectIds: string[], open: boolean): Partial<SidebarPrefs> {
  return open ? { collapsed: [], expanded: [...projectIds] } : { collapsed: [...projectIds], expanded: [] };
}

let searchFold: ((open: boolean) => void) | null = null;

/** While a search is on, folding or opening every project is the search's
 *  own, and goes when it does; null once it's over. */
export const foldAllInSearch = (fold: ((open: boolean) => void) | null) => void (searchFold = fold);

/** Fold every one of `projectIds` shut, or open them all, and remember it. */
export function foldAllProjects(projectIds: string[], open: boolean) {
  if (searchFold) return searchFold(open);
  setSidebarPrefs(setAllOpen(projectIds, open));
}

/** Clicking a project's row: the one you're in folds shut or opens again;
 *  another becomes the one you're in, open. */
export function clickProject(p: SidebarPrefs, projectId: string, selected: string | null): Partial<SidebarPrefs> {
  if (projectId !== selected) return { collapsed: without(p.collapsed, projectId) };
  return setOpen(p, projectId, selected, !isOpen(p, projectId, selected));
}

/** Going to a thread, or a hidden project: the project it's in opens. */
export function openOnPick(p: SidebarPrefs, projectId: string): Partial<SidebarPrefs> {
  return { collapsed: without(p.collapsed, projectId) };
}

/** Going to a project itself (⌘1–9, ⌘K, Go to, one just added): it opens, and
 *  so does the list it's in, folded away or not. */
export function showOnPick(p: SidebarPrefs, projectId: string): Partial<SidebarPrefs> {
  return { ...openOnPick(p, projectId), projectsFolded: false };
}
