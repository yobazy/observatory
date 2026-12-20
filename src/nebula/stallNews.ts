// Tells a project's lead when one of its threads is cut off mid-work
// (deskLeft.ts newStalls()), from leadRunner.ts's tick. Which stalls were
// told is kept across restarts, so each is told once, and one that came
// while the app was closed is told when it opens.
import type { LeadEvent, Leads } from "./lead";
import { doneWith, newStalls } from "./deskLeft";
import { allLanded } from "./landed";
import { listedProject, threadAgents, type State } from "./store";

const KEY = "observatory.stallsTold";
/** How long after a line that didn't go before it's tried again, each time. */
const AGAIN_MS = [1, 5, 15, 60].map((min) => min * 60_000);
/** When each thread was first seen cut off. */
const seen = new Map<string, number>();
/** Being sent now, or not to be tried again before this time. */
const waiting = new Map<string, number>();
const tries = new Map<string, number>();
let told: Record<string, number> | null = null;

function toldNow(): Record<string, number> {
  if (told) return told;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    told = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    told = {};
  }
  return told!;
}

/** Whether the machine a row is on is in and answering: while one isn't, its
 *  threads only look cut off. */
export function reachable(s: Pick<State, "machineOf" | "hubs" | "link" | "loaded">, id: string): boolean {
  const machine = s.machineOf[id];
  if (!machine) return s.loaded && s.link.state === "connected";
  const hub = s.hubs[machine];
  return !!hub?.loaded && hub.state === "connected";
}

/** This Mac's link dropped: every thread's moment starts over once it's back. */
export const stallsPaused = () => seen.clear();

/** The stalls to tell each project's running lead of now, by lead. One in
 *  another machine's copy of the project goes to the lead of the project
 *  it's listed with, when that copy has none of its own. */
export function stallEvents(s: State, leads: Leads, now = Date.now()): Map<string, LeadEvent[]> {
  const out = new Map<string, LeadEvent[]>();
  const projectOf = (worktreeId: string) => {
    const own = s.worktrees[worktreeId]?.project_id;
    return own === undefined ? null : leads[own] ? own : listedProject(s, own);
  };
  const led = threadAgents(s).filter((a) => leads[projectOf(a.worktree_id) ?? ""]);
  // One whose machine went away starts its moment over once it's back.
  for (const a of led) if (!reachable(s, a.id)) seen.delete(a.id);
  const news = newStalls(
    led.filter((a) => reachable(s, a.id) && (s.worktrees[a.worktree_id].is_main || !doneWith(s.git[a.worktree_id], s.prs[a.worktree_id]))),
    toldNow(),
    seen,
    now,
  );
  for (const a of news) {
    if ((waiting.get(a.id) ?? 0) > now) continue;
    waiting.set(a.id, Infinity);
    const projectId = projectOf(a.worktree_id)!;
    const leadId = leads[projectId];
    out.set(leadId, [...(out.get(leadId) ?? []), { kind: "stalled", threadId: a.id, projectId, leadId }]);
  }
  return out;
}

/** How telling them went: kept as told; to be tried again in a while, less
 *  often each time; or, the lead having been stopped, for the next one. */
export function stallsTold(s: Pick<State, "agents" | "loaded" | "prefs" | "hubs">, events: readonly LeadEvent[], how: "went" | "failed" | "stopped", now = Date.now()) {
  for (const { threadId } of events) {
    if (how !== "failed") {
      waiting.delete(threadId);
      tries.delete(threadId);
      continue;
    }
    const n = tries.get(threadId) ?? 0;
    tries.set(threadId, n + 1);
    waiting.set(threadId, now + AGAIN_MS[Math.min(n, AGAIN_MS.length - 1)]);
  }
  if (how !== "went") return;
  // Threads that are gone are forgotten, once every machine's are in.
  if (allLanded(s)) told = Object.fromEntries(Object.entries(toldNow()).filter(([id]) => s.agents[id]));
  for (const { threadId } of events) if (s.agents[threadId]) toldNow()[threadId] = s.agents[threadId].status_changed_at;
  try {
    localStorage.setItem(KEY, JSON.stringify(told));
  } catch {
    // Without storage it's known until the app quits.
  }
}
