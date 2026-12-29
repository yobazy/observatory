// Which of Dispatch's waiting tasks start now, and what each of the rest
// waits for (S152). Each machine has room of its own, so a task held on one,
// or held by its own project's limit or disk, never holds the next in line.
// Pure, with what it needs to know of the machines passed in: launchRoom.ts
// has that, and batchRunner.ts acts on it.
// Value imports name their .ts files: the tests load this module in Node.
import { schedule, type Conditions } from "./dispatchPolicy.ts";
import { HOME_LANE, type BatchTask } from "./batch.ts";
import { homeCard, type Cards } from "./cards.ts";
import { GROWING_MS, setLimit, UNKNOWN_LIMIT } from "./machineLoad.ts";
import { MOMENTS_CAP, MOMENTS_LANE } from "./newTask.ts";
import type { Agent, AgentStatus } from "./types";

/** Statuses that hold a slot. A slot frees when the session finishes or is
 *  terminated; one waiting on you still holds it, and so does one that's
 *  only disconnected (the link dropped, not the session). */
const WORKING: AgentStatus[] = ["fresh", "running", "needs_feedback", "disconnected"];
/** A session Dispatch didn't start holds a slot only while its turn is
 *  under way: a thread left waiting on you, or finished, isn't working, and
 *  counting the dozens of those would hold every launch back. */
const OUTSIDE_WORKING: AgentStatus[] = ["running"];
/** How long a session just created may be missing from the store (its
 *  entity can land after the Ack) and still hold its slot. */
const ARRIVAL_MS = 30_000;

/** Whether a task holds a slot: its launch is out, or its session is still
 *  working (or waiting on you). */
export function occupies(t: BatchTask, agents: Record<string, Agent>, now = Date.now()): boolean {
  if (t.state === "launching") return true;
  if (t.state !== "launched" || !t.agentId) return false;
  const a = agents[t.agentId];
  if (!a) return now - (t.launchedAt ?? 0) < ARRIVAL_MS;
  return !a.archived && WORKING.includes(a.status);
}

/** What there is to know of the machines tasks run on; null is this one. */
export interface Room {
  ofTask(t: BatchTask): string | null;
  ofAgent(a: Agent): string | null;
  /** Threads at once there. */
  limit(machine: string | null): number;
  /** What to call it: "pc", "this Mac". */
  name(machine: string | null): string;
  /** Why nothing can start there at all: it's out of reach. */
  away(machine: string | null): string | null;
  /** What's short there for one more thread, with `growing` others started
   *  too lately for its reading to show; `idle` when none runs there. */
  short(machine: string | null, t: BatchTask, growing: number, idle: boolean): string | null;
  laneName(lane: string): string;
}

export interface Limits {
  /** Threads at once on each machine, where there's no `room` to say. */
  globalCap: number;
  /** A lane's own cap: a Shared project's (or Home's) concurrency. */
  laneCap: (lane: string) => number;
  /** Pending tasks that wait anyway: a budget holds them (budgetHold.ts). */
  held?: (t: BatchTask) => boolean;
  room?: Room;
  conditions?: Conditions;
}

/** What a pending task waits for. */
export interface Wait {
  /** "memory is low on pc (2 GB of 31 GB free)". */
  why: string;
  /** One Start anyway doesn't lift: its project's own limit, or its machine
   *  out of reach. */
  own: boolean;
  /** The thread holding the machine for heavy work, once it has one. */
  by?: string;
}

/** Whether a task needs its machine's one turn at heavy work. */
const isHeavy = (t: BatchTask) => !!(t.policy?.heavy || t.policy?.gpuGB);
/** One waiting on you isn't building anything, and could wait all night: the
 *  next goes by what the machine reads. One that's only disconnected may
 *  still be at work there, so it keeps its turn. */
const waitsOnYou = (t: BatchTask, agents: Record<string, Agent>) =>
  t.state === "launched" && !!t.agentId && agents[t.agentId]?.status === "needs_feedback";

/** Everything on one machine, with nothing known of it but the cap. */
const oneMachine = (cap: number): Room => ({
  ofTask: () => null,
  ofAgent: () => null,
  limit: () => cap,
  name: () => "this machine",
  away: () => null,
  short: () => null,
  laneName: (lane) => lane,
});

/** Sessions working that no task here started: from New task, a fan-out,
 *  a terminal. They count against their machine's limit too, not a lane's. */
function outside(tasks: BatchTask[], agents: Record<string, Agent>): Agent[] {
  const ours = new Set(tasks.map((t) => t.agentId).filter((x): x is string => !!x));
  return Object.values(agents).filter((a) => !ours.has(a.id) && !a.archived && OUTSIDE_WORKING.includes(a.status));
}

const are = (n: number, what: string) => `${n} ${what}${n === 1 ? " is" : "s are"}`;

/** The pending tasks to launch now, in plan order, and what each of the
 *  others waits for, by task id (less those a budget holds). */
export function launchPlan(
  tasks: BatchTask[],
  agents: Record<string, Agent>,
  limits: Limits,
  now = Date.now(),
): { launch: BatchTask[]; waits: Map<string, Wait> } {
  const room = limits.room ?? oneMachine(limits.globalCap);
  const launch: BatchTask[] = [];
  const waits = new Map<string, Wait>();
  const running = new Map<string | null, number>();
  const growing = new Map<string | null, number>();
  const inLane = new Map<string, number>();
  const add = <K>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);

  for (const a of outside(tasks, agents)) add(running, room.ofAgent(a));
  for (const t of tasks) {
    if (!occupies(t, agents, now)) continue;
    const machine = room.ofTask(t);
    add(running, machine);
    if (t.lane) add(inLane, t.lane);
    if (now - Math.max(t.launchingAt ?? 0, t.launchedAt ?? 0) < GROWING_MS) add(growing, machine);
  }
  const { ordered, blocked } = schedule(tasks, limits.conditions ?? { enabled: [], awayUntil: 0, report: null }, now);
  /** Who has each machine's turn at heavy work. */
  const heavy = new Map<string | null, BatchTask>();
  for (const t of tasks) {
    if (isHeavy(t) && occupies(t, agents, now) && !waitsOnYou(t, agents)) heavy.set(room.ofTask(t), t);
  }
  for (const t of ordered) {
    if (t.state !== "pending" || limits.held?.(t)) continue;
    const machine = room.ofTask(t);
    const reason = blocked.get(t.id);
    if (reason) {
      waits.set(t.id, { why: reason, own: true });
      continue;
    }
    const holder = isHeavy(t) && !t.loadOverride ? heavy.get(machine) : undefined;
    if (holder) {
      waits.set(t.id, { why: `“${holder.text.slice(0, 60)}” has this machine’s turn for heavy work`, own: false, by: holder.agentId });
      continue;
    }
    const lane = t.lane ? (inLane.get(t.lane) ?? 0) : 0;
    const n = running.get(machine) ?? 0;
    const cap = t.lane ? Math.max(1, limits.laneCap(t.lane)) : 0;
    const limit = room.limit(machine);
    if (t.lane && lane >= cap) {
      waits.set(t.id, { why: `${are(lane, "task")} running in ${room.laneName(t.lane)}, and its limit is ${cap}`, own: true });
      continue;
    }
    const away = room.away(machine);
    if (away) {
      waits.set(t.id, { why: away, own: true });
      continue;
    }
    if (!t.loadOverride) {
      const why =
        n >= limit
          ? `${are(n, "thread")} running on ${room.name(machine)}, and its limit is ${limit}`
          : room.short(machine, t, growing.get(machine) ?? 0, n === 0);
      if (why) {
        waits.set(t.id, { why, own: false });
        continue;
      }
    }
    if (isHeavy(t)) heavy.set(machine, t);
    launch.push(t);
    add(running, machine);
    add(growing, machine);
    if (t.lane) add(inLane, t.lane);
  }
  return { launch, waits };
}

/** The pending tasks to launch now. */
export const nextLaunchable = (tasks: BatchTask[], agents: Record<string, Agent>, limits: Limits, now = Date.now()): BatchTask[] =>
  launchPlan(tasks, agents, limits, now).launch;

/** The cap from the prefs where a machine's size isn't known. */
export const globalCap = (pref: unknown): number => setLimit(pref) ?? UNKNOWN_LIMIT;

/** A lane's cap from the cards: the Shared project's concurrency, or Home's. */
export function laneCapper(cards: Cards): (lane: string) => number {
  return (lane) => (lane === MOMENTS_LANE ? MOMENTS_CAP : lane === HOME_LANE ? homeCard(cards)?.card.concurrency : cards[lane]?.concurrency) ?? 1;
}

/** "3 waiting", with the reason when it's the same for all of them. */
export function waitingWords(n: number, waits: ReadonlyMap<string, Wait>): string {
  const whys = new Set([...waits.values()].map((w) => w.why));
  return `${n} waiting${whys.size === 1 && waits.size === n ? `: ${[...whys][0]}` : ""}`;
}
