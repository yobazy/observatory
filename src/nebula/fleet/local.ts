// This Mac as one machine among the paired ones (S76): the app's own store
// already holds its daemon's world, so it isn't wrapped in a socket; this
// turns it into what the shared grouping reads (projectGroups.ts,
// projectThreads.ts), under the host id `local`.
import type { Machine } from "../projectGroups.ts";
import type { ThreadMachine, ThreadWorld } from "../projectThreads.ts";
import type { LinkState } from "../types";

export const LOCAL = "local";

/** The parts of the app's state this reads. */
export interface LocalState extends ThreadWorld {
  link: LinkState;
  loaded: boolean;
  prefs: { projectPriorities?: Record<string, string>; taskPriorities?: Record<string, string> };
}

export type FleetMachine = Machine & ThreadMachine;

export function localMachine(s: LocalState, name = "This Mac"): FleetMachine {
  return {
    hostId: LOCAL,
    name,
    world: { projects: s.projects, worktrees: s.worktrees, agents: s.agents },
    online: s.loaded && s.link.state === "connected",
    projectPriorities: s.prefs.projectPriorities,
    taskPriorities: s.prefs.taskPriorities,
  };
}
