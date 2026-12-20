// Tells a project's lead when one of its threads is cut off mid-work
// (deskLeft.ts newStalls()), from leadRunner.ts's tick. Which stalls were
// told is kept across restarts, so each is told once, and one that came
// while the app was closed is told when it opens.
import type { LeadEvent, Leads } from "./lead";
import { newStalls } from "./deskLeft";
import { threadAgents, type State } from "./store";

const KEY = "observatory.stallsTold";
const seen = new Map<string, number>();

function loadTold(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** Whether the machine a row is on is in and answering: while one isn't, its
 *  threads only look cut off. */
export function reachable(s: Pick<State, "machineOf" | "hubs" | "link" | "loaded">, id: string): boolean {
  const machine = s.machineOf[id];
  if (!machine) return s.loaded && s.link.state === "connected";
  const hub = s.hubs[machine];
  return !!hub?.loaded && hub.state === "connected";
}

/** The stalls to tell each project's running lead of now. */
export function stallEvents(s: State, leads: Leads, now = Date.now()): LeadEvent[] {
  const led = threadAgents(s).filter((a) => leads[s.worktrees[a.worktree_id]?.project_id ?? ""]);
  // One whose machine went away starts its moment over once it's back.
  for (const a of led) if (!reachable(s, a.id)) seen.delete(a.id);
  const told = loadTold();
  const news = newStalls(
    led.filter((a) => reachable(s, a.id)),
    told,
    seen,
    now,
  );
  if (!news.length) return [];
  // Threads that are gone are forgotten as new ones are kept.
  const kept = Object.fromEntries(Object.entries(told).filter(([id]) => s.agents[id]));
  for (const a of news) kept[a.id] = a.status_changed_at;
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Without storage each is told again after a restart.
  }
  return news.map((a) => {
    const projectId = s.worktrees[a.worktree_id].project_id;
    return { kind: "stalled", threadId: a.id, projectId, leadId: leads[projectId] };
  });
}
