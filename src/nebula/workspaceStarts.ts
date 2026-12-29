// A task queued into a workspace, from a marked moment's card: the workspaces
// it can go in, the one picked last, and joining it once the task has its
// thread. Free of the app, so its tests run under Node.
import type { NewTask } from "./newTask.ts";
import type { RunOnChoice } from "./runOn.ts";
import type { Agent } from "./types.ts";
import { byRecent, placeOfProject, samePlace, type Opened, type Workspace, type World } from "./workspaces.ts";

/** A workspace a project's task can start in, and the machine it's on: the
 *  task has to run there, since a workspace holds one machine's threads. */
export interface WorkspaceChoice {
  workspace: Workspace;
  machine: string | null;
}

/** The workspaces of a project on every machine that can take a task now,
 *  the one used last first. */
export function workspaceChoices(s: Pick<World, "projects" | "machineOf">, list: readonly Workspace[], choices: RunOnChoice[], opened: Opened): WorkspaceChoice[] {
  const places = choices.flatMap((c) => {
    const project = c.ready && c.projectId ? s.projects[c.projectId] : undefined;
    return project ? [placeOfProject(s, project)] : [];
  });
  return byRecent(list, opened)
    .filter((w) => places.some((p) => samePlace(p, w)))
    .map((workspace) => ({ workspace, machine: workspace.machine }));
}

/** The one a task goes in: `id`, while it's on the machine the task runs on. */
export const workspaceAt = (offered: WorkspaceChoice[], id: string | null, machine: string | null) =>
  offered.find((c) => c.workspace.id === id && c.machine === machine)?.workspace;

type Starts = Pick<NewTask, "workspaceId"> & { state: string; agentId?: string };

/** Queued tasks whose thread is here now, to put in their workspace. One whose
 *  thread or checkout hasn't been listed yet is left for later. */
export function readyToJoin<T extends Starts>(tasks: T[], s: { agents: Record<string, Pick<Agent, "worktree_id">>; worktrees: Record<string, unknown> }) {
  return tasks.flatMap((task) => {
    const agent = task.state === "launched" && task.agentId ? s.agents[task.agentId] : undefined;
    return task.workspaceId && agent && s.worktrees[agent.worktree_id] ? [{ task, workspace: task.workspaceId, agent: task.agentId! }] : [];
  });
}

const KEY = "observatory.momentWorkspace";

/** The workspace the last moment's task went in; null when it went in none. */
export function lastWorkspace(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberWorkspace(id: string | null) {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // Not remembered next time; that's all.
  }
}
