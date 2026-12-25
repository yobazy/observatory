// The Matrix's work in motion (S112) from the app's state: every thread but
// the leads' and the assistant's, read as riceMotion.ts takes them, each under
// the project it's listed as (another machine's twin under this Mac's), so
// its repo path matches the one ideas name. An archived thread is read only
// when a started idea names it (to land it). A branch's PR goes on its
// newest live thread, so one PR isn't counted once per thread.
import { isAssistant } from "./assistant";
import { isChats } from "./chats";
import { underListed } from "./ideaProject";
import { inMotion, prOwners, type MotionThread } from "./riceMotion";
import { listedProject, threadAgents, type State } from "./store";

/** What the Matrix reads of the app's state, for useMemo to watch. */
export type MotionState = Pick<State, "agents" | "worktrees" | "projects" | "prs" | "machineOf"> & {
  prefs: Pick<State["prefs"], "ideas" | "threadRice" | "projectReach" | "followUps" | "topLead">;
};

export function motionThreads(s: MotionState): MotionThread[] {
  const claimed = new Set((s.prefs.ideas ?? []).flatMap((i) => (i.startedAs ? [i.startedAs] : [])));
  const agents = threadAgents(s as Pick<State, "agents" | "prefs">).filter((a) => !a.archived || claimed.has(a.id));
  const owners = prOwners(agents);
  const out: MotionThread[] = [];
  for (const a of agents) {
    const wt = s.worktrees[a.worktree_id];
    if (!wt) continue;
    const project = s.projects[listedProject(s, wt.project_id)] ?? s.projects[wt.project_id];
    if (isAssistant(project) || isChats(project)) continue;
    const pr = s.prs[wt.id]?.kind === "found" ? (s.prs[wt.id] as Extract<State["prs"][string], { kind: "found" }>).pr : null;
    out.push({
      id: a.id,
      name: a.name,
      project: project?.repo_path ?? null,
      status: a.status,
      unseen: a.unseen,
      archived: a.archived,
      since: a.status_changed_at,
      archivedAt: a.archived_at,
      prompted: a.recent_prompts.length > 0,
      followUp: s.prefs.followUps?.[a.id] !== undefined,
      pr: pr && owners.get(wt.id) === a.id ? { number: pr.number, state: pr.state, checks: pr.checks } : null,
      merged: pr?.state === "merged",
    });
  }
  return out;
}

/** What's in motion now, and the started ideas that have landed. */
export function motionNow(s: MotionState, today: string, now = Date.now()) {
  return inMotion({
    ideas: underListed(s, s.prefs.ideas ?? []),
    threads: motionThreads(s),
    threadRice: s.prefs.threadRice,
    projectReach: s.prefs.projectReach,
    today,
    now,
  });
}
