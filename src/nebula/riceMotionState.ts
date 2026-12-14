// The Matrix's work in motion (S112) from the app's state: every thread but
// the leads' and the assistant's, read as riceMotion.ts takes them, each under
// the project it's listed as (another machine's twin under this Mac's), so
// its repo path matches the one ideas name.
import { isAssistant } from "./assistant";
import { inMotion, type MotionThread } from "./riceMotion";
import { listedProject, threadAgents, type State } from "./store";

export function motionThreads(s: State): MotionThread[] {
  const out: MotionThread[] = [];
  for (const a of threadAgents(s)) {
    const wt = s.worktrees[a.worktree_id];
    if (!wt) continue;
    const project = s.projects[listedProject(s, wt.project_id)] ?? s.projects[wt.project_id];
    if (isAssistant(project)) continue;
    const pr = s.prs[wt.id];
    const first = [...a.recent_prompts].sort((x, y) => x.submitted_at - y.submitted_at)[0];
    out.push({
      id: a.id,
      name: a.name,
      project: project?.repo_path ?? null,
      status: a.status,
      unseen: a.unseen,
      archived: a.archived,
      since: a.status_changed_at,
      prompt: first?.text ?? null,
      pr: pr?.kind === "found" ? { number: pr.pr.number, state: pr.pr.state, checks: pr.pr.checks } : null,
      held: !!s.limits[a.id],
      stalled: !!s.stalls[a.id],
    });
  }
  return out;
}

/** What's in motion now, and the started ideas that have landed. */
export function motionNow(s: State, today: string) {
  return inMotion({
    ideas: s.prefs.ideas ?? [],
    threads: motionThreads(s),
    threadRice: s.prefs.threadRice,
    projectReach: s.prefs.projectReach,
    today,
  });
}
