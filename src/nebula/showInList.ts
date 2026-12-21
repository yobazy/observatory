// What "show in the list" (components/showInList.ts) changes in the app's
// state: the project the list opens on, and the machine filter, dropped only
// when it would hide that project or the thread under it.
import { listedProject, machineFilterOf, sortedProjects, type State } from "./store.ts";
import { onMachine } from "./remote.ts";

export function revealPatch(s: State, project: string, agent?: string): Pick<State, "selectedProject"> & Partial<Pick<State, "machineFilter">> {
  const listed = listedProject(s, project);
  const filter = machineFilterOf(s);
  const shown = sortedProjects(s).some((p) => p.id === listed) && (!agent || !s.agents[agent] || onMachine(filter, s.machineOf[agent] ?? null));
  return shown ? { selectedProject: listed } : { selectedProject: listed, machineFilter: null };
}
