// The room each machine has for Dispatch's waiting tasks (launchOrder.ts),
// from what the app knows now: which machine each thread is on, whether it
// can be reached, and its last reading (machineLoadWatch.ts). One place, so
// the queue, the board, New task and a lead all give the same reason.
import { conditions, useConditionsVersion } from "./dispatchConditions";
import { useLimits } from "./limitsLoad";
import { useEffect, useMemo } from "react";
import { allBatches, newTaskBatch, useBatches } from "./batch";
import { allCards, homeCard, useCards, type Cards } from "./cards";
import { holdOn, holds } from "./budgetHold";
import { laneCapper, launchPlan, globalCap, type Limits, type Room, type Wait } from "./launchOrder";
import { GB, diskFolder, shortage, threadLimit } from "./machineLoad";
import { loadOf, readLoad, useReadings, type Machine } from "./machineLoadWatch";
import { getState, useAppState, type State } from "./store";

type RoomState = Pick<State, "projects" | "agents" | "machineOf" | "hubs" | "prefs">;

/** What to call a machine in a sentence. */
export const machineWords = (s: Pick<State, "prefs">, machine: Machine): string => machine ?? (s.prefs.machineName?.trim() || "this Mac");

function roomOf(s: RoomState, cards: Cards): Room {
  const projectOf = (t: { target: string; projectId?: string | null }) => (t.target === "project" ? t.projectId : homeCard(cards)?.key) ?? "";
  return {
    ofTask: (t) => s.machineOf[projectOf(t)] ?? null,
    ofAgent: (a) => s.machineOf[a.id] ?? null,
    limit: (m) => threadLimit(s.prefs.dispatchCap, loadOf(m)),
    name: (m) => machineWords(s, m),
    laneName: (lane) => s.projects[lane]?.name ?? (lane === "home" ? "Home" : lane),
    away: (m) => (m && s.hubs[m]?.state !== "connected" ? `${machineWords(s, m)} can't be reached` : null),
    short: (m, t, growing, idle) => {
      const name = machineWords(s, m);
      const load = loadOf(m);
      // Not read yet: a moment, then by its numbers, or without them.
      if (load === undefined) return `checking what ${name} has free`;
      if (t.policy?.provider && m) return "choose this machine’s default agent for a remote task";
      if (t.policy?.gpuGB && (load?.gpu_free ?? 0) < t.policy.gpuGB * GB)
        return `need ${t.policy.gpuGB} GB of free GPU memory on ${name}${load?.gpu_free == null ? " (no reading)" : ""}`;
      if (t.policy?.heavy && !load) return `no CPU or build reading on ${name}`;
      if (t.policy?.heavy && load && (load.heavy.running.length || load.heavy.waiting.length || (load.cpu?.used ?? 0) >= 0.9))
        return `builds or CPU busy on ${name}`;
      const repo = s.projects[projectOf(t)]?.repo_path;
      return load && shortage(load, repo ? diskFolder(repo) : null, growing, name, idle);
    },
  };
}

/** The limits tasks launch within now. */
export function limitsNow(s: RoomState = getState(), cards: Cards = allCards()): Limits {
  return { conditions: conditions(), globalCap: globalCap(s.prefs.dispatchCap), laneCap: laneCapper(cards), room: roomOf(s, cards) };
}

/** What each pending task waits for, by its id. One a budget holds isn't
 *  here: the board says that itself (budgetHold.ts). */
export function waitsNow(s: State = getState(), cards: Cards = allCards()): Map<string, Wait> {
  const tasks = allBatches().flatMap((b) => b.tasks);
  if (!tasks.some((t) => t.state === "pending")) return new Map();
  const held = holds(s, cards);
  return launchPlan(tasks, s.agents, { ...limitsNow(s, cards), held: (t) => !!holdOn(t, held) }).waits;
}

export function useWaits(): Map<string, Wait> {
  const s = useAppState();
  const cards = useCards();
  const batches = useBatches();
  const readings = useReadings();
  const limits = useLimits();
  const changes = useConditionsVersion();
  return useMemo(
    () => waitsNow(s, cards),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.agents, s.prefs, s.projects, s.machineOf, s.hubs, s.usage, s.minute, cards, batches, readings, limits, changes],
  );
}

/** Why one more task in `projectId` would wait, or null when it would start:
 *  behind those already waiting for the same room. */
export function waitFor(projectId: string, s: State = getState(), cards: Cards = allCards()): string | null {
  const machine = s.machineOf[projectId] ?? null;
  // Nothing known yet isn't a reason to send a task to the queue.
  if (!(machine && s.hubs[machine]?.state !== "connected") && loadOf(machine) === undefined) return null;
  const mine = newTaskBatch({ text: "", projectId }, cards, "new").tasks;
  // Its project's own limit is for tasks Dispatch runs: New task starts in it as it always has.
  mine[0].lane = null;
  const tasks = [...allBatches().flatMap((b) => b.tasks), ...mine];
  // One a budget holds takes no room; nor does a budget send this one to wait.
  const held = holds(s, cards);
  return launchPlan(tasks, s.agents, { ...limitsNow(s, cards), held: (t) => t !== mine[0] && !!holdOn(t, held) }).waits.get(mine[0].id)?.why ?? null;
}

/** waitFor(), kept current while New task is open. */
export function useWaitFor(projectId: string | null | undefined): string | null {
  const s = useAppState();
  const cards = useCards();
  const batches = useBatches();
  const readings = useReadings();
  const machine = projectId ? (s.machineOf[projectId] ?? null) : null;
  useEffect(() => {
    if (projectId) void readLoad(machine, 10_000);
  }, [projectId, machine]);
  return useMemo(
    () => (projectId ? waitFor(projectId, s, cards) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, s.agents, s.prefs, s.projects, s.machineOf, s.hubs, cards, batches, readings],
  );
}

/** "Memory is low on pc (…)", to start a sentence. */
export const sentence = (why: string): string => why.charAt(0).toUpperCase() + why.slice(1);
