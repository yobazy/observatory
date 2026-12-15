// Where the Threads page (ThreadsPage.tsx) stands: its tab and sort, kept
// across launches, and the project it's filtered to. Anything can open it on
// a tab and project: the sidebar's "Show all" and "in progress" mark, ⌘K, the
// rail.
import { useSyncExternalStore } from "react";
import { setState } from "./store";
import { readPagePrefs, writePagePrefs, type ThreadsSort, type ThreadsTab } from "./threadsPage";

const KEY = "observatory.threadsPage";

export interface ThreadsNav {
  tab: ThreadsTab;
  sort: ThreadsSort;
  project: string | null;
}

function load(): ThreadsNav {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // Remembering is a convenience.
  }
  return { ...readPagePrefs(raw), project: null };
}

let nav: ThreadsNav = load();
const listeners = new Set<() => void>();

export function setThreadsNav(patch: Partial<ThreadsNav>) {
  nav = { ...nav, ...patch };
  try {
    localStorage.setItem(KEY, writePagePrefs(nav));
  } catch {
    // As above.
  }
  listeners.forEach((l) => l());
}

export function useThreadsNav(): ThreadsNav {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => nav,
  );
}

/** Open the Threads page, on a tab and project when given; otherwise as it
 *  was left, every project. */
export function openThreads(to: { tab?: ThreadsTab; project?: string | null } = {}) {
  setThreadsNav({ ...(to.tab ? { tab: to.tab } : {}), project: to.project ?? null });
  setState({ view: "threads" });
}
