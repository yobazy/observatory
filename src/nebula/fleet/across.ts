// The desktop's sidebar by project across machines (S76, stage 1): a
// project on this Mac gains the other machines' threads in it, each marked
// with its machine; a project only on other machines follows as a row of
// its own, marked with where it is. The grouping is the phone's
// (projectGroups.ts, projectThreads.ts). Pure, so its tests run under Node.
import { groupProjects, type Origin, type ProjectGroup } from "../projectGroups.ts";
import { groupThreads, type HostThread } from "../projectThreads.ts";
import { LOCAL, type FleetMachine } from "./local.ts";

/** What another machine adds to one of this Mac's projects. */
export interface Elsewhere {
  /** The other machines it's on, by name, in the machines' order. */
  machines: string[];
  /** Their threads in it, in one order, unarchived. */
  threads: HostThread[];
}

/** A project only on other machines. */
export interface Remote {
  group: ProjectGroup;
  threads: HostThread[];
}

export interface Across {
  /** By this Mac's project id; only projects that live elsewhere too. */
  elsewhere: Record<string, Elsewhere>;
  /** Projects this Mac doesn't have, in the groups' order. */
  remote: Remote[];
}

export const NONE: Across = { elsewhere: {}, remote: [] };

/** This Mac (`local`, host id LOCAL) and the paired machines (`others`),
 *  grouped by project with the origins known so far. */
export function acrossMachines(local: FleetMachine, others: FleetMachine[], origins: Record<string, Origin>): Across {
  if (!others.length) return NONE;
  const groups = groupProjects([local, ...others], origins);
  const elsewhere: Record<string, Elsewhere> = {};
  const remote: Remote[] = [];
  for (const g of groups) {
    const here = g.locations.filter((l) => l.hostId === LOCAL);
    const away = g.locations.filter((l) => l.hostId !== LOCAL);
    if (!away.length) continue;
    const threads = groupThreads(away, others);
    if (!here.length) {
      remote.push({ group: g, threads });
      continue;
    }
    const machines = [...new Set(away.map((l) => l.hostName))];
    for (const l of here) elsewhere[l.projectId] = { machines, threads };
  }
  return { elsewhere, remote };
}
