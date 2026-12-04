// How the left side of the window is laid out, remembered per Mac:
// - "river": one column. Projects fold open in place to show their tasks.
//   It groups by project or by status, and ⌘B shrinks it to a rail of icons.
// - "columns": the projects sidebar and the tasks column side by side.
import { useSyncExternalStore } from "react";

export type SidebarLayout = "river" | "columns";
export type GroupBy = "project" | "status";
export type SidebarPrefs = {
  layout: SidebarLayout;
  groupBy: GroupBy;
  /** ⌘B in the river: icons only. */
  rail: boolean;
  /** Pinned projects, by id: kept open beside the one you're in, and listed under Pinned. */
  pinned: string[];
  /** The project you're in, folded shut by clicking it. */
  folded: string | null;
};

export const SIDEBAR_KEY = "observatory.sidebar.layout";
const DEFAULTS: SidebarPrefs = { layout: "river", groupBy: "project", rail: false, pinned: [], folded: null };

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
    groupBy: v.groupBy === "status" ? "status" : "project",
    rail: v.rail === true,
    pinned: Array.isArray(v.pinned) ? v.pinned.filter((p): p is string => typeof p === "string") : [],
    folded: typeof v.folded === "string" ? v.folded : null,
  };
}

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
  setSidebarPrefs((p) => ({ pinned: p.pinned.includes(projectId) ? p.pinned.filter((id) => id !== projectId) : [...p.pinned, projectId] }));
}

/** Whether a project shows its tasks in the river: the one you're in unless
 *  you folded it, and any you pinned open. */
export function isOpen(p: SidebarPrefs, projectId: string, selected: string | null): boolean {
  return p.pinned.includes(projectId) || (projectId === selected && p.folded !== projectId);
}

/** Clicking a project's row: the one you're in folds shut or opens again;
 *  another becomes the one you're in, open. */
export function clickProject(p: SidebarPrefs, projectId: string, selected: string | null): Partial<SidebarPrefs> {
  if (projectId !== selected) return { folded: null };
  return { folded: p.folded === projectId ? null : projectId };
}
