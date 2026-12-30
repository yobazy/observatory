// The status bar along the window's bottom edge (StatusBar.tsx): which items
// it has, which are shown, and the counts they read. Kept free of React so
// the tests can run it.
import type { Agent } from "./types";

export type StatusItem = "usage" | "threads" | "git" | "servers" | "awake" | "load" | "machines" | "nebula";

/** Left to right. The attention pill isn't listed: it's pinned right and
 *  only there when something needs doing. */
export const STATUS_ITEMS: { id: StatusItem; label: string }[] = [
  { id: "usage", label: "Usage" },
  { id: "threads", label: "Threads" },
  { id: "git", label: "Git" },
  { id: "servers", label: "Dev servers" },
  { id: "awake", label: "Keep awake" },
  { id: "load", label: "CPU and memory" },
  { id: "machines", label: "Machines" },
  { id: "nebula", label: "nebula connection" },
];

export interface StatusBarPrefs {
  /** The whole bar; on unless turned off. */
  statusBar?: boolean;
  /** Items hidden from its right-click menu. */
  statusBarHidden?: StatusItem[];
  /** Keep the Mac from sleeping: "auto" only while a thread works. */
  keepAwake?: KeepAwake;
  /** The usage chips: the most-used window alone, or the 5-hour and the week (S73). */
  limitsMode?: "compact" | "detailed";
}

export type KeepAwake = "off" | "on" | "auto";

export function shownItems(prefs: StatusBarPrefs): StatusItem[] {
  const hidden = new Set(prefs.statusBarHidden ?? []);
  return STATUS_ITEMS.map((i) => i.id).filter((id) => !hidden.has(id));
}

/** The hidden list with one item flipped. */
export function toggleItem(prefs: StatusBarPrefs, id: StatusItem): StatusItem[] {
  const hidden = new Set(prefs.statusBarHidden ?? []);
  if (hidden.has(id)) hidden.delete(id);
  else hidden.add(id);
  return STATUS_ITEMS.map((i) => i.id).filter((i) => hidden.has(i));
}

/** Threads working and waiting on you, leads left out by the caller. */
export function threadCounts(agents: Agent[]): { working: number; waiting: number } {
  let working = 0;
  let waiting = 0;
  for (const a of agents) {
    if (a.archived) continue;
    if (a.status === "running") working++;
    else if (a.status === "needs_feedback") waiting++;
  }
  return { working, waiting };
}

/** Whether caffeinate should be holding the Mac awake. */
export function wantAwake(mode: KeepAwake | undefined, working: number): boolean {
  return mode === "on" || (mode === "auto" && working > 0);
}
