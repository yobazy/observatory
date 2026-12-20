// Tells a project's lead when one of its threads is cut off mid-work
// (deskLeft.ts newStalls()), from leadRunner.ts's tick. Which stalls were
// told is kept across restarts, so each is told once, and one that came
// while the app was closed is told when it opens.
import type { LeadEvent, Leads } from "./lead";
import { doneWith, newStalls } from "./deskLeft";
import { listedProject, threadAgents, type State } from "./store";

const KEY = "observatory.stallsTold";
/** How long after a line that didn't go before it's tried again. */
const AGAIN_MS = 60_000;
/** When each thread was first seen cut off. */
const seen = new Map<string, number>();
/** Being sent now, or not to be tried again before this time. */
const waiting = new Map<string, number>();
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

/** How telling them went: kept as told, or to be tried again in a while. */
export function stallsTold(s: Pick<State, "agents">, events: readonly LeadEvent[], went: boolean, now = Date.now()) {
  // Threads that are gone are forgotten as new ones are kept.
  if (went) told = Object.fromEntries(Object.entries(toldNow()).filter(([id]) => s.agents[id]));
  for (const { threadId } of events) {
    if (went) waiting.delete(threadId);
    else waiting.set(threadId, now + AGAIN_MS);
    const a = s.agents[threadId];
    if (went && a) told![threadId] = a.status_changed_at;
  }
  if (!went) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(told));
  } catch {
    // Without storage it's known until the app quits.
  }
}
