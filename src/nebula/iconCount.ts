// The number on the iPhone app's icon, worked out by a machine's serve while
// the app is closed (src/headless/icon.ts, serve/icon/): what the Decisions
// tab's badge would count of that machine's threads, by the same rules
// (waiting.ts), without what's put away and without its leads' chats. Pure,
// so its tests run under Node.
import type { Agent, Project, Worktree } from "./types";
import type { Entry } from "./transcript";
import { findLeads, readRoster, readTopLead } from "./findLeads.ts";
import { decisionsAcross, leavesAt, READ_LAST, readForNow, toRead, triage, waitingFrom, type Waiting } from "./waiting.ts";
import { threadKey, type ThreadMachine } from "./projectThreads.ts";

/** What the serve knows of its own machine. */
export interface IconWorld {
  now: number;
  projects: Project[];
  worktrees: Worktree[];
  agents: Agent[];
  /** `lead_roster`'s answer and the desktop's `topLead` pref. */
  roster: unknown;
  topLead: unknown;
  /** What's put away here: decisionKey()s with the thread's own id. */
  away: string[];
}

/** The threads whose replies the count needs, and how much of each. */
export interface IconReads {
  read: { id: string; session: string; kind: string }[];
  last: number;
}

export interface IconCount {
  n: number;
  /** When the next card goes under Older by itself; null when none will. */
  until: number | null;
}

const HERE = "here";
const byId = <T extends { id: string }>(xs: T[]): Record<string, T> => Object.fromEntries(xs.map((x) => [x.id, x]));

function machineOf(w: IconWorld): { machines: ThreadMachine[]; hide: Set<string> } {
  const world = { projects: byId(w.projects), worktrees: byId(w.worktrees), agents: byId(w.agents) };
  const leads = findLeads(world, { roster: readRoster(w.roster), top: readTopLead(w.topLead) });
  return { machines: [{ hostId: HERE, name: HERE, world }], hide: new Set(leads.map((l) => threadKey(HERE, l.agentId))) };
}

export function iconReads(w: IconWorld): IconReads {
  const { machines, hide } = machineOf(w);
  const read = toRead(machines, w.now, hide)
    .filter((r) => readForNow(r.agent, w.now))
    .map((r) => ({ id: r.agent.id, session: r.agent.session_id ?? "", kind: r.agent.kind }));
  return { read, last: READ_LAST };
}

/** `talk`: each read thread's messages; none for one that couldn't be read. */
export function iconCount(w: IconWorld, talk: Record<string, Pick<Entry, "n" | "kind" | "text">[] | null>): IconCount {
  const { machines, hide } = machineOf(w);
  const found = new Map<string, Waiting | null>();
  for (const a of w.agents) {
    const entries = talk[a.id];
    if (entries) found.set(threadKey(HERE, a.id), waitingFrom(a, entries));
  }
  const away = new Set(w.away.map((k) => threadKey(HERE, k)));
  const { fresh } = triage(decisionsAcross(machines, found, away, w.now, hide), w.now);
  const ends = fresh.map(leavesAt).filter((at) => at > 0);
  return { n: fresh.length, until: ends.length ? Math.min(...ends) : null };
}
