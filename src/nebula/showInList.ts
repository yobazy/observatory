// What "show in the list" (components/showInList.ts) changes in the app's
// state: the project the list opens on, and the machine filter, dropped only
// when it would hide that project or the thread under it.
import { isAssistant } from "./assistant.ts";
import { isChats } from "./chats.ts";
import { listedProject, machineFilterOf, sortedProjects, type State } from "./store.ts";
import { onMachine } from "./remote.ts";
import type { Project } from "./types.ts";

/** The page of the list a project's threads are on: a chat's is Chats. The
 *  assistant's is none, as its folder is only its chat. */
export const listPageOf = (project: Pick<Project, "repo_path"> | undefined): "threads" | "chats" | null =>
  !project || isAssistant(project) ? null : isChats(project) ? "chats" : "threads";

export function revealPatch(s: State, project: string, agent?: string): Pick<State, "selectedProject"> & Partial<Pick<State, "machineFilter">> {
  const listed = listedProject(s, project);
  const filter = machineFilterOf(s);
  const shown = sortedProjects(s).some((p) => p.id === listed) && (!agent || !s.agents[agent] || onMachine(filter, s.machineOf[agent] ?? null));
  return shown ? { selectedProject: listed } : { selectedProject: listed, machineFilter: null };
}
