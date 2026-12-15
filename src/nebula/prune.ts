// The desktop prefs with what belongs to gone tasks and projects dropped,
// so deleted ones don't pile up in the prefs file. Pure, so its tests run
// under Node; organize.ts runs it on every write.
import type { State } from "./store";
import type { DesktopPrefs } from "./theme";
import { liveNotes } from "./branchNotes.ts";
import { liveThreadRice } from "./riceMotion.ts";

/** What `pruned` reads of the app's state. */
export type PruneState = Pick<State, "loaded" | "agents" | "worktrees" | "projects"> & Partial<Pick<State, "hubs">>;

/** Per-task and per-project prefs whose task or project is gone, dropped.
 *  Left alone before the first snapshot, and while another machine's
 *  threads haven't landed yet (S44): theirs aren't gone, just not here. */
export function pruned(s: PruneState, prefs: DesktopPrefs): DesktopPrefs {
  if (!s.loaded || Object.values(s.hubs ?? {}).some((h) => !h.loaded)) return prefs;
  const keep = <V>(rec: Record<string, V> | undefined) =>
    rec && Object.fromEntries(Object.entries(rec).filter(([id]) => id in s.agents));
  const pinnedTasks =
    prefs.pinnedTasks &&
    Object.fromEntries(
      Object.entries(prefs.pinnedTasks)
        .filter(([wt]) => wt in s.worktrees)
        .map(([wt, ids]) => [wt, ids.filter((id) => id in s.agents)] as const)
        .filter(([, ids]) => ids.length > 0),
    );
  const repos = new Set(Object.values(s.projects).map((p) => p.repo_path));
  const ofRepo = <V>(rec: Record<string, V> | undefined) => rec && Object.fromEntries(Object.entries(rec).filter(([r]) => repos.has(r)));
  return {
    ...prefs,
    projectOrder: prefs.projectOrder?.filter((r) => repos.has(r)),
    // Folders stay, emptied or not: a project removed and added again
    // goes back to the list, not into a folder it left.
    projectFolders: prefs.projectFolders?.map((f) => ({ ...f, projects: f.projects.filter((r) => repos.has(r)) })),
    projectAliases: ofRepo(prefs.projectAliases),
    projectTags: ofRepo(prefs.projectTags),
    projectPriorities: ofRepo(prefs.projectPriorities),
    hiddenProjects: ofRepo(prefs.hiddenProjects),
    threadTagLists: ofRepo(prefs.threadTagLists),
    threadTagColors: ofRepo(prefs.threadTagColors),
    pinnedTasks,
    taskColors: keep(prefs.taskColors),
    taskPriorities: keep(prefs.taskPriorities),
    threadTags: keep(prefs.threadTags),
    activeThreads: keep(prefs.activeThreads),
    careLevels: keep(prefs.careLevels),
    // A thread's own Read view detail (readDetail.ts).
    threadReadDetail: keep(prefs.threadReadDetail),
    followUps: keep(prefs.followUps),
    autoFollowUps: keep(prefs.autoFollowUps),
    // Threads kept out of parking (park.ts), once nebula has deleted them.
    parkKeep: keep(prefs.parkKeep),
    // "Continued from" links (continuation.ts), by the thread that continues.
    continuedFrom: keep(prefs.continuedFrom),
    // A thread's own Matrix score (riceMotion.ts), once it's archived as well as gone.
    threadRice: liveThreadRice(prefs.threadRice, s.agents),
    // Branch notes (branchNotes.ts), once their worktree is deleted.
    worktreeNotes: liveNotes(prefs.worktreeNotes, new Set(Object.values(s.worktrees).map((w) => w.path))),
  };
}
