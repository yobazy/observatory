// Each machine's load (machineLoad.ts), as last read: this one's from the
// app's own machine_load, another's over its connection. Read every 30
// seconds, or as often as asked, while something on screen shows it, and by Dispatch's queue
// (batchRunner.ts) before it starts anything. Each connected machine is also
// read once a minute whatever shows (watchPressure), so that when one drops,
// it's known whether it was low on memory.
import { useEffect, useSyncExternalStore } from "react";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { getState, subscribe as onState } from "./store";
import { diskFolder, lowWhenLost, pressureAt, STALE_MS, type MachineLoad } from "./machineLoad.ts";
import type { HubLink } from "./remote";

export { STALE_MS };

/** Null: this machine. */
export type Machine = string | null;
/** `load` is null when it couldn't be read (an older server, say). */
export interface Reading {
  at: number;
  /** When its memory was last read as low; gone once a reading has it back. */
  pressure?: number;
  load: MachineLoad | null;
}

const WATCH_MS = 30_000;
/** Often enough that a low reading is still recent (STALE_MS) when a dead
 *  connection is noticed, up to 28 s late (socket.ts). */
const PRESSURE_MS = 60_000;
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

/** The machines out of reach that were low on memory when they went. */
let low: ReadonlySet<string> = new Set();
let links: Record<string, HubLink> = {};

/** A machine's low reading is from before it was lost: forget it. */
function forgetPressure(machine: string) {
  const r = readings.get(machine);
  if (r?.pressure !== undefined) readings = new Map(readings).set(machine, { ...r, pressure: undefined });
}

/** Read a machine that's just back, once what it was asked before is settled. */
const readAfresh = (machine: string) => void (asking.get(machine) ?? Promise.resolve()).then(() => readLoad(machine));

function followLinks() {
  const { hubs } = getState();
  if (hubs === links) return;
  const was = links;
  links = hubs;
  const now = Date.now();
  low = new Set(Object.keys(hubs).filter((m) => lowWhenLost(was[m], hubs[m], low.has(m), readings.get(m)?.pressure, now)));
  for (const m of new Set([...Object.keys(was), ...Object.keys(hubs)])) {
    const back = hubs[m]?.state === "connected" && was[m]?.state !== "connected";
    if (back || was[m]?.url !== hubs[m]?.url) forgetPressure(m);
    // After this change: the projects whose disks it's asked about land with it.
    if (back) setTimeout(readAfresh, 0, m);
  }
  listeners.forEach((l) => l());
}

let watching = false;

/** Start noting which machines are low on memory as they drop: each is read
 *  as it connects, then once a minute while it stays connected, even with the
 *  status bar or the window hidden. */
export function watchPressure() {
  if (watching) return;
  watching = true;
  onState(followLinks);
  followLinks();
  setInterval(() => {
    for (const [m, h] of Object.entries(getState().hubs)) if (h.state === "connected") void readLoad(m, PRESSURE_MS / 2);
  }, PRESSURE_MS);
}

/** Whether `machine` is out of reach and was low on memory when it went. */
export const useLowWhenLost = (machine: string): boolean => useSyncExternalStore(subscribe, () => low.has(machine));
