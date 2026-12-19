// A project on more than one machine, as Projects lists it: a block for
// each machine, its leads' chats and then its threads, so one machine's
// never mix with another's. In the order the project names its machines
// ("pc · mac"), each machine's threads kept in the order they came. Pure,
// so its tests run under Node.
import type { Location } from "./projectGroups";

export interface MachineBlock<T, L> {
  /** The machine it's for; null when the project is on just one, or nothing
   *  is listed, and so it needs no name. */
  machine: { hostId: string; name: string; online: boolean } | null;
  leads: L[];
  rows: T[];
}

/** A machine with no lead and no thread has no block. */
export function machineBlocks<T extends { hostId: string }, L extends { hostId: string }>(
  locations: Pick<Location, "hostId" | "hostName" | "online">[],
  rows: T[],
  leads: L[],
): MachineBlock<T, L>[] {
  const machines = [...new Map(locations.map((l) => [l.hostId, { hostId: l.hostId, name: l.hostName, online: l.online }])).values()];
  const blocks =
    machines.length > 1
      ? machines.map((machine) => ({
          machine,
          leads: leads.filter((l) => l.hostId === machine.hostId),
          rows: rows.filter((r) => r.hostId === machine.hostId),
        }))
      : [];
  const some = blocks.filter((b) => b.leads.length || b.rows.length);
  return some.length ? some : [{ machine: null, leads, rows }];
}
