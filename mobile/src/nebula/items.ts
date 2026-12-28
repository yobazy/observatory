// One row per piece of work (S161) on the phone: the shared rule
// (`@shared/nebula/hostItems`) over each machine's world, with the pull
// request of each branch that has a thread open. Those are asked of the
// machine, a few at a time, while a list that shows them is on screen.
import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { foldPr, type PullRequest } from "@shared/nebula/prFold";
import type { HostThread } from "@shared/nebula/projectThreads";
import type { Task } from "@shared/nebula/taskStates";
import type { WorkGroup } from "@shared/nebula/workItems";
import type { Agent } from "@shared/nebula/types";
import { foldRows, foldTasks, hostGroups, hostStage, type PrOf } from "@shared/nebula/hostItems";
import type { StageNow } from "@shared/nebula/workStage";
import { conn } from "./client";
import type { HostMachine } from "./fleet";
import { getApp, online } from "./store";
import { inLanes } from "./decisionReads";
import type { World } from "./reducer";
import { useGated } from "./asleep";
import { stopsIn, useStops } from "./threadState";

// ---- pull requests ----

/** How long a branch's pull request is gone by before it's asked again. */
const PR_STALE_MS = 5 * 60_000;
/** How many are asked of one machine at once. */
const PR_LANES = 2;

let prs: ReadonlyMap<string, PullRequest | null> = new Map();
const askedAt = new Map<string, number>();
const subs = new Set<() => void>();
const listen = (fn: () => void) => (subs.add(fn), () => void subs.delete(fn));
const prKey = (hostId: string, worktreeId: string) => `${hostId}\n${worktreeId}`;
const usePrs = () => useGated(listen, () => prs);

/** Keep what a thread's own screen read, so the lists agree with it. */
export function notePr(hostId: string, worktreeId: string, pr: PullRequest | null) {
  prs = new Map(prs).set(prKey(hostId, worktreeId), pr);
  askedAt.set(prKey(hostId, worktreeId), Date.now());
  subs.forEach((f) => f());
}

export async function askPr(hostId: string, w: { id: string; path: string }) {
  const key = prKey(hostId, w.id);
  askedAt.set(key, Date.now());
  try {
    const r = await conn(hostId).invoke<{ kind: string; pr?: Record<string, unknown> }>("gh_pr", { path: w.path });
    if (r.kind === "found" && r.pr) notePr(hostId, w.id, foldPr(r.pr));
    else if (r.kind === "none") notePr(hostId, w.id, null);
  } catch {
    // Unknown still: its rows say less.
  }
}

/** Read the pull requests of the branches with a thread open, while `on`. */
export function useItemPrs(machines: readonly HostMachine[], on: boolean) {
  useEffect(() => {
    if (!on) return;
    const pass = () => {
      if (AppState.currentState !== "active") return;
      for (const m of machines) {
        if (!m.world.loaded || !online(getApp(), m.hostId)) continue;
        const open = new Set(Object.values(m.world.agents).filter((a) => !a.archived).map((a) => a.worktree_id));
        const due = Object.values(m.world.worktrees).filter((w) => open.has(w.id) && !w.is_main && Date.now() - (askedAt.get(prKey(m.hostId, w.id)) ?? 0) > PR_STALE_MS);
        // Taken now, so a pass that comes meanwhile doesn't ask them again.
        for (const w of due) askedAt.set(prKey(m.hostId, w.id), Date.now());
        void inLanes(due, PR_LANES, () => AppState.currentState !== "active", (w) => askPr(m.hostId, w));
      }
    };
    pass();
    const t = setInterval(pass, 60_000);
    return () => clearInterval(t);
  }, [machines, on]);
}

// ---- items ----

const grouped = new WeakMap<World, { prs: unknown; of: Map<string, WorkGroup> }>();
/** A machine's threads by piece of work, worked out once per change to it. */
function groupsFor(hostId: string, world: World, prOf: PrOf): Map<string, WorkGroup> {
  const had = grouped.get(world);
  if (had && had.prs === prs) return had.of;
  const of = hostGroups(hostId, world, prOf);
  grouped.set(world, { prs, of });
  return of;
}

const prOf: PrOf = (hostId, worktreeId) => prs.get(prKey(hostId, worktreeId));
/** A branch's pull request as last read: null for none, undefined until it's known. */
export function usePrOf(hostId: string, worktreeId: string | undefined): PullRequest | null | undefined {
  return usePrs().get(prKey(hostId, worktreeId ?? ""));
}
/** Each of a machine's branches' pull requests, asked for where it isn't known, and
 *  again now and then until it's merged:
 *  a lookup that's a new one only when something was read. */
export function usePrLook(hostId: string, trees: readonly { id: string; path: string }[], up: boolean): (worktreeId: string) => PullRequest | null | undefined {
  const read = usePrs();
  const due = up ? trees.filter((t) => read.get(prKey(hostId, t.id))?.state !== "merged" && Date.now() - (askedAt.get(prKey(hostId, t.id)) ?? 0) > PR_STALE_MS) : [];
  const ids = due.map((t) => t.id).join();
  useEffect(() => {
    for (const w of due) askedAt.set(prKey(hostId, w.id), Date.now());
    void inLanes(due, PR_LANES, () => false, (w) => askPr(hostId, w));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, ids]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (id: string) => read.get(prKey(hostId, id)), [hostId, read]);
}
const NONE: ReadonlyMap<string, WorkGroup> = new Map();
const groupsAcross = (machines: readonly HostMachine[]) => (hostId: string) => {
  const m = machines.find((x) => x.hostId === hostId);
  return m ? groupsFor(hostId, m.world, prOf) : NONE;
};

/** The threads whose label says Limit reached, the same set until one changes. */
function useLimited(): ReadonlySet<string> {
  const stops = useStops();
  return useMemo(() => stopsIn(stops).limited, [stops]);
}

/** A way to list rows with each piece of work once: rows in, rows out, the
 *  same function until something it goes by changes. */
export function useFoldRows(machines: readonly HostMachine[]) {
  const limited = useLimited();
  const read = usePrs();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => <T extends HostThread>(rows: readonly T[]) => foldRows(rows, machines, groupsAcross(machines), prOf, limited), [machines, read, limited]);
}

/** Tasks, each piece of work once. */
export function useFoldTasks(tasks: readonly Task[], machines: readonly HostMachine[]) {
  const limited = useLimited();
  const read = usePrs();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => foldTasks(tasks, machines, groupsAcross(machines), prOf, limited), [tasks, machines, read, limited]);
}

/** The piece of work a thread is of, for its own screen: where it stands,
 *  and its other threads, the builder first. */
export function useThreadWork(hostId: string, world: World, id: string): { stage: StageNow | null; builder: Agent | null; reviewers: Agent[] } {
  const limited = useLimited();
  const read = usePrs();
  return useMemo(() => {
    const groups = groupsFor(hostId, world, prOf);
    const g = groups.get(id);
    if (!g) return { stage: null, builder: null, reviewers: [] };
    return {
      stage: hostStage(hostId, world, groups, g, prOf, limited),
      builder: (g.builder && world.agents[g.builder]) || null,
      reviewers: g.reviewers.map((r) => world.agents[r]).filter((a): a is Agent => !!a && (!a.archived || a.id === id)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, world, id, read, limited]);
}

/** Whether a thread's work is merged, and when, where GitHub said; null when it isn't. */
export function useMergeOf(machines: readonly HostMachine[]) {
  const read = usePrs();
  return useMemo(
    () => (hostId: string, agent: Agent): { at?: number } | null => {
      const m = machines.find((x) => x.hostId === hostId);
      const groups = m && groupsFor(hostId, m.world, prOf);
      const g = groups?.get(agent.id);
      const stage = g && hostStage(hostId, m!.world, groups!, g, prOf)?.stage;
      return stage === "merged" || stage === "cleared" ? { at: prOf(hostId, g!.worktree)?.mergedAt } : null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [machines, read],
  );
}

/** The builder's name and "its review", for a review's card in Decisions. */
export function useWorkName(machines: readonly HostMachine[]) {
  const read = usePrs();
  return useMemo(
    () => (hostId: string, agent: Agent) => {
      const m = machines.find((x) => x.hostId === hostId);
      const g = m && groupsFor(hostId, m.world, prOf).get(agent.id);
      const b = g?.builder && g.builder !== agent.id ? m!.world.agents[g.builder] : null;
      return b ? { name: b.name, review: true } : { name: agent.name, review: false };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [machines, read],
  );
}
