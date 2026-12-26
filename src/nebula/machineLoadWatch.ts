// Each machine's load (machineLoad.ts), as last read: this one's from the
// app's own machine_load, another's over its connection. Read every 30
// seconds, or as often as asked, while something on screen shows it, and by Dispatch's queue
// (batchRunner.ts) before it starts anything.
import { useEffect, useSyncExternalStore } from "react";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { getState } from "./store";
import { diskFolder, pressureAt, type MachineLoad } from "./machineLoad.ts";

/** Null: this machine. */
export type Machine = string | null;
/** `load` is null when it couldn't be read (an older server, say). */
export interface Reading {
  at: number;
  pressure?: number;
  load: MachineLoad | null;
}

const WATCH_MS = 30_000;
/** Older than this, a reading says nothing about now. */
export const STALE_MS = 2 * 60_000;
const GIVE_UP_MS = 8_000;

let readings = new Map<Machine, Reading>();
const asking = new Map<Machine, Promise<void>>();
const listeners = new Set<() => void>();

/** The folders whose disks count there: where its projects' worktrees go. */
function foldersOn(machine: Machine): string[] {
  const s = getState();
  const repos = Object.values(s.projects).filter((p) => (s.machineOf[p.id] ?? null) === machine);
  return [...new Set(repos.map((p) => diskFolder(p.repo_path)))].sort();
}

async function read(machine: Machine): Promise<MachineLoad | null> {
  if (isPreview()) return (await import("./mockLoad")).mockLoad(machine, foldersOn(machine));
  const late = new Promise<null>((r) => setTimeout(() => r(null), GIVE_UP_MS));
  return Promise.race([invokeOn<MachineLoad>(machine, "machine_load", { folders: foldersOn(machine) }).catch(() => null), late]);
}

/** Read a machine now, unless it was within `maxAge`. Never fails. */
export function readLoad(machine: Machine, maxAge = 0): Promise<void> {
  const was = readings.get(machine);
  if (was && Date.now() - was.at < maxAge) return Promise.resolve();
  const under = asking.get(machine);
  if (under) return under;
  const job = read(machine).then((load) => {
    asking.delete(machine);
    const at = Date.now();
    const pressure = pressureAt(readings.get(machine)?.pressure, load, at);
    readings = new Map(readings).set(machine, { at, load, pressure });
    listeners.forEach((l) => l());
  });
  asking.set(machine, job);
  return job;
}

/** The reading for `machine`: undefined when there's none that's recent. */
export function loadOf(machine: Machine, now = Date.now()): MachineLoad | null | undefined {
  const r = readings.get(machine);
  return r && now - r.at < STALE_MS ? r.load : undefined;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Every machine's last reading. */
export const useReadings = (): ReadonlyMap<Machine, Reading> => useSyncExternalStore(subscribe, () => readings);

/** Keep these machines read while the caller is on screen, and the window is
 *  showing. */
export function useLoads(machines: Machine[], every = WATCH_MS): ReadonlyMap<Machine, Reading> {
  const key = JSON.stringify(machines);
  useEffect(() => {
    const look = () => {
      if (!document.hidden) (JSON.parse(key) as Machine[]).forEach((m) => void readLoad(m, every / 2));
    };
    look();
    const timer = setInterval(look, every);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [key, every]);
  return useReadings();
}

/** Keep checking while a disconnect notice is visible, even with the status bar hidden. */
export function useRecentPressure(machine: string): boolean {
  const at = useLoads([machine]).get(machine)?.pressure;
  return at !== undefined && Date.now() - at < STALE_MS;
}
