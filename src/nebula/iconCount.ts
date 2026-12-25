// The number on the iPhone app's icon, worked out by a machine's serve while
// the app is closed (src/headless/icon.ts, serve/icon/): what the Decisions
// tab's badge would count of that machine's threads, by the same rules
// (waiting.ts): its projects' leads by what's open on their desks
// (leadWaiting.ts), without what's put away. Pure, so its tests run under Node.
import type { Agent, Project, Worktree } from "./types";
import type { Entry } from "./transcript";
import { findLeads, readRoster, readTopLead } from "./findLeads.ts";
import { leadFrom } from "./leadWaiting.ts";
import { decisionsAcross, LEAD_LAST, leavesAt, READ_LAST, readForNow, toRead, triage, waitingFrom, withoutPutAway, type Waiting } from "./waiting.ts";
import { threadKey, type ThreadMachine } from "./projectThreads.ts";
import { givenToParents, readOrigins } from "./toParent.ts";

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
  /** Who started which thread (origins.rs), and when each turn began that
   *  found its thread read (serve/given.rs). */
  origins?: unknown;
  asked?: Record<string, number>;
}

/** The threads whose replies the count needs, and how much of each. */
export interface IconReads {
  /** `last`: this many of its messages, rather than `last` for all. */
  read: { id: string; session: string; kind: string; last?: number }[];
  last: number;
}

export interface IconCount {
  n: number;
  /** When the next card goes under Older by itself; null when none will. */
  until: number | null;
  /** The threads whose news went to another agent: no push about them. */
  given: string[];
}

const HERE = "here";
const byId = <T extends { id: string }>(xs: T[]): Record<string, T> => Object.fromEntries(xs.map((x) => [x.id, x]));

function machineOf(w: IconWorld): { machines: ThreadMachine[]; hide: Set<string>; leads: Set<string> } {
  const world = { projects: byId(w.projects), worktrees: byId(w.worktrees), agents: byId(w.agents) };
  const leads = findLeads(world, { roster: readRoster(w.roster), top: readTopLead(w.topLead) });
  const keys = (ls: typeof leads) => new Set(ls.map((l) => threadKey(HERE, l.agentId)));
  return { machines: [{ hostId: HERE, name: HERE, world }], hide: keys(leads), leads: keys(leads.filter((l) => l.projectId !== null)) };
}

export function iconReads(w: IconWorld): IconReads {
  const { machines, hide, leads } = machineOf(w);
  const read = toRead(machines, w.now, hide, leads)
    // One at work may have asked since its turn began.
    .filter((r) => readForNow(r.agent, w.now) || (leads.has(r.key) && r.agent.status === "running"))
    .map((r) => ({ id: r.agent.id, session: r.agent.session_id ?? "", kind: r.agent.kind, ...(leads.has(r.key) ? { last: LEAD_LAST } : {}) }));
  return { read, last: READ_LAST };
}

/** `talk`: each read thread's messages; none for one that couldn't be read. */
export function iconCount(w: IconWorld, talk: Record<string, Pick<Entry, "n" | "kind" | "text" | "at">[] | null>): IconCount {
  const { machines, hide, leads } = machineOf(w);
  const found = new Map<string, Waiting | null>();
  const gone = new Set(w.away);
  for (const a of w.agents) {
    const entries = talk[a.id];
    if (entries) found.set(threadKey(HERE, a.id), leads.has(threadKey(HERE, a.id)) ? leadFrom(a, entries) : waitingFrom(a, entries));
  }
  const away = new Set(w.away.map((k) => threadKey(HERE, k)));
  const { given, next } = givenToParents(w.agents, {
    worktrees: machines[0].world.worktrees,
    origins: readOrigins(w.origins),
    asks: (id) => {
      const got = found.get(threadKey(HERE, id));
      return !!got && !!withoutPutAway(got, gone);
    },
    began: (id) => w.asked?.[id],
    now: w.now,
  });
  machines[0].given = given;
  const { fresh } = triage(decisionsAcross(machines, found, away, w.now, hide, leads), w.now);
  const ends = [...fresh.map(leavesAt), next ?? 0].filter((at) => at > 0);
  return { n: fresh.length, until: ends.length ? Math.min(...ends) : null, given: [...given.keys()] };
}
