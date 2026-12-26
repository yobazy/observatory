// The world saying-what-you-want (intent.ts, S142) reads words against,
// built from the store: the projects ⌘K lists, the threads that aren't
// archived, the pages, Settings' tabs and entries, and the open thread.
import { treeName } from "./copies";
import { PAGES, type World } from "./intent";
import { isIdle } from "./queue";
import { settingsEntries } from "./settingsIndex";
import { SETTINGS_TABS } from "./settingsRows";
import { sortedProjects, threadAgents, waitingAgents, type State } from "./store";

export function intentWorld(s: State): World {
  const waiting = new Set(waitingAgents(s).map((a) => a.id));
  const threads = threadAgents(s)
    .filter((a) => !a.archived)
    .flatMap((a) => {
      const wt = s.worktrees[a.worktree_id];
      const project = wt ? s.projects[wt.project_id] : undefined;
      if (!wt || !project) return [];
      return [
        {
          id: a.id,
          name: a.name,
          project: project.id,
          projectName: project.name,
          branch: treeName(wt, s),
          machine: s.machineOf[a.id] || s.machineOf[a.worktree_id] || null,
          busy: !isIdle(a),
          needsYou: waiting.has(a.id),
          recentAt: a.status_changed_at,
        },
      ];
    });
  const sel = s.selectedSession;
  return {
    projects: sortedProjects(s).map((p) => ({ id: p.id, name: p.name, machine: s.machineOf[p.id] ?? null })),
    threads,
    pages: PAGES,
    settingsTabs: SETTINGS_TABS,
    settings: settingsEntries(),
    openThread: sel && "Agent" in sel && s.agents[sel.Agent] && !s.agents[sel.Agent].archived ? sel.Agent : null,
  };
}
