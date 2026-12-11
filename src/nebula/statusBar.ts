// The status bar along the window's bottom edge (StatusBar.tsx): which items
// it has, which are shown, and the counts they read. Kept free of React so
// the tests can run it.
import type { Agent } from "./types";

export type StatusItem = "usage" | "threads" | "git" | "servers" | "awake" | "machines" | "nebula";

/** Left to right. The attention pill isn't listed: it's pinned right and
 *  only there when something needs doing. */
export const STATUS_ITEMS: { id: StatusItem; label: string }[] = [
  { id: "usage", label: "Usage" },
  { id: "threads", label: "Threads" },
  { id: "git", label: "Git" },
  { id: "servers", label: "Dev servers" },
  { id: "awake", label: "Keep awake" },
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

/** A plan's rolling usage window (Claude's 5-hour and weekly limits), with
 *  when it resets. The orca-ideas branch reads these; until it lands the
 *  list is empty and the usage item shows today's spend alone. */
export interface LimitWindow {
  label: string;
  /** 0–1 of the window used. */
  used: number;
  /** Unix ms. */
  resetsAt: number;
}

/** "2h 05m", "14m", "now": how long until a window resets. */
export function untilReset(resetsAt: number, now = Date.now()): string {
  const mins = Math.max(0, Math.round((resetsAt - now) / 60_000));
  if (mins === 0) return "now";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h}h ${String(mins % 60).padStart(2, "0")}m`;
  return `${Math.round(h / 24)}d`;
}
