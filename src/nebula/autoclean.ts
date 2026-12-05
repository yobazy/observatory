// Which worktrees are done with, so their threads and worktree can go without
// a click: once a branch's PR has merged at the commit checked out and every
// thread there has stopped, nothing in the worktree is left to lose. Began
// with moment tasks (moments.ts), whose reviewer merges their PR; now any
// branch. Pure, so its tests run under Node; prs.ts acts on it, after
// cleanup.rs's own git checks (cleanupRunner.ts, gitKeeps).
import type { State } from "./store";

/** What `cleanable` reads of the app's state. */
export type CleanState = Pick<State, "loaded" | "worktrees" | "agents" | "selectedSession" | "git" | "prs"> & {
  /** Pinned threads by worktree (prefs.pinnedTasks): a pin keeps it. */
  pinned?: Record<string, string[]>;
};

/** How long a thread has stopped before its worktree goes, so its last reply
 *  can still be read as it lands. */
export const GRACE_MS = 60_000;

/** Whether `head` is what the PR merged: its own commit, or that commit
 *  rebased with nothing added. */
export function holdsPrWork(pr: { headOid: string; rebasedHead?: string }, head: string | null | undefined): boolean {
  return !!head && (head === pr.headOid || head === pr.rebasedHead);
}

const STOPPED = new Set(["finished", "terminated", "disconnected"]);

/** Worktrees whose PR merged what's checked out, with nothing uncommitted,
 *  every thread stopped a minute or more, none pinned, and none of them the
 *  one open in front of you (`watching`). New files aren't counted here: the
 *  app's own are in every worktree, and cleanup.rs asks git which are yours. */
export function cleanable(s: CleanState, now: number, watching: boolean): string[] {
  if (!s.loaded) return [];
  const open = s.selectedSession && "Agent" in s.selectedSession ? s.agents[s.selectedSession.Agent] : undefined;
  return Object.values(s.worktrees)
    .filter((wt) => {
      if (wt.is_main) return false;
      const p = s.prs[wt.id];
      const g = s.git[wt.id];
      if (p?.kind !== "found" || p.pr.state !== "merged" || !g || "error" in g) return false;
      if (!holdsPrWork(p.pr, g.head)) return false;
      if (g.staged + g.unstaged + g.conflicted > 0) return false;
      if (watching && open?.worktree_id === wt.id) return false;
      const threads = Object.values(s.agents).filter((a) => a.worktree_id === wt.id);
      if (threads.some((a) => !a.archived && s.pinned?.[wt.id]?.includes(a.id))) return false;
      return threads.every((a) => a.archived || (STOPPED.has(a.status) && now - a.status_changed_at >= GRACE_MS));
    })
    .map((wt) => wt.id);
}
