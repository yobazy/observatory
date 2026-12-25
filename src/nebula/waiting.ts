// What's waiting on you to decide, for the desktop's Decisions (decisions.ts,
// Inbox.tsx) and the phone's Decisions tab (S83), so both lists agree: a
// thread whose latest reply's card asks you something, or one stopped on a
// prompt in its terminal, and a project's lead with questions open on its
// desk (leadWaiting.ts), once however many it has. Which threads can take an answer, the order, and
// what you put away are here; reading each thread's transcript is the app's.
// Pure, so its tests run under Node.
import type { Agent } from "./types";
import { asksYou, type Card } from "./replycard.ts";
import { pendingCard, type Pending } from "./openDecisions.ts";
import { promptContext } from "./replyPassage.ts";
import type { DeskQuestion } from "./leadDesk.ts";
import { rowOf, threadKey, type HostThread, type ThreadMachine } from "./projectThreads.ts";

/** A thread waiting on you: its latest reply's decisions, or a choice its
 *  terminal is showing (`prompt`), which can come up before any card. */
export interface Waiting extends Omit<Pending, "card"> {
  agent: Agent;
  /** Its latest reply's card: always there unless it's a `prompt`. */
  card: Card | null;
  /** It stopped on a prompt in its terminal: a permission, a question. */
  prompt: boolean;
  /** What it said this turn before the prompt came up. */
  said: string;
  /** Set on a project's lead: the question on its desk behind each number,
   *  in order; none at a prompt. */
  lead?: { questions: DeskQuestion[] };
}

/** Since when it has waited on you (ms): a lead from its newest question,
 *  as its desk keeps older ones while it works on. */
export const since = (w: Pick<Waiting, "agent" | "prompt" | "lead">): number =>
  w.lead?.questions.length && !w.prompt ? Math.max(...w.lead.questions.map((q) => q.changedAt)) * 1000 : w.agent.status_changed_at;

type Entries = { n: number; kind: string; text: string }[];

/** What `agent` waits on you for, from its transcript's entries; null when
 *  nothing. */
export function waitingFrom(agent: Agent, entries: Entries): Waiting | null {
  const prompt = agent.status === "needs_feedback";
  const got = pendingCard(entries);
  if (prompt) {
    // Its terminal waits whatever the transcript says; the card, if any,
    // is only context.
    const { asked, said } = promptContext(entries);
    return { agent, prompt, said, n: got?.n ?? -1, card: got?.card ?? null, asked, earlier: [] };
  }
  return got && { ...got, agent, prompt, said: "" };
}

/** A prompt, before (or without) its transcript being read. */
export const promptOnly = (agent: Agent): Waiting => ({ agent, prompt: true, said: "", n: -1, card: null, asked: "", earlier: [] });

/** Finished threads quiet this long aren't read: what they asked is stale. */
export const STALE_MS = 14 * 24 * 3600_000;

/** A thread that can take an answer now: a turn ended, or a prompt up. One
 *  working, stopped or cut off can't; a finished one with an answer queued
 *  (`queued`) already has it. A prompt still needs answering even with a
 *  reply queued behind it. */
export const canAnswer = (a: Agent, queued: boolean, now: number) =>
  !a.archived && !!a.session_id && (a.status === "needs_feedback" || (a.status === "finished" && !queued && now - a.status_changed_at < STALE_MS));

/** The desktop's Decisions order: waiting on a prompt first, since it holds
 *  up a turn under way, then the newest. */
export const byWaiting = (a: Agent, b: Agent) =>
  Number(b.status === "needs_feedback") - Number(a.status === "needs_feedback") || b.status_changed_at - a.status_changed_at;

/** The same of what's found: a lead by its newest question. */
export const byAsked = (a: Waiting, b: Waiting) => Number(b.prompt) - Number(a.prompt) || since(b) - since(a);

/** One decision, as `thread:entry` (the desktop's thread is its agent id,
 *  the phone's `hostId/agentId`): its latest reply's entry, or `p` and when
 *  the prompt came up; a lead's, a number for what its desk asks. */
export const decisionKey = (thread: string, w: Pick<Waiting, "prompt" | "n" | "agent">) =>
  `${thread}:${w.prompt ? `p${w.agent.status_changed_at}` : w.n}`;

/** Without what you put away (`away`, decisionKey()s): a whole decision, or
 *  earlier replies' left-open ones; null when that was all. */
export function withoutPutAway(w: Waiting, away: ReadonlySet<string>, thread = w.agent.id): Waiting | null {
  if (away.has(decisionKey(thread, w))) return null;
  if (w.prompt) return w;
  const earlier = w.earlier.filter((d) => !away.has(`${thread}:${d.entry}`));
  if (!earlier.length && !(w.card && asksYou(w.card))) return null;
  return { ...w, earlier };
}

/** The keys a put-away decision keeps away: its own, and each earlier
 *  reply's it carried, so they stay away when the next reply asks anew. */
export const putAwayKeys = (thread: string, w: Waiting) => [decisionKey(thread, w), ...w.earlier.map((d) => `${thread}:${d.entry}`)];

/** The newest few hundred: enough for any thread still around. */
export const PUT_AWAY_MAX = 300;

/** The stored put-away keys, read back; nothing from something unreadable. */
export function readPutAway(raw: string | null | undefined): Set<string> {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

/** The list to store with `add` put away too, the oldest dropped past the cap. */
export function withPutAway(keys: Iterable<string>, add: readonly string[], max = PUT_AWAY_MAX): string[] {
  const all = new Set(keys);
  for (const k of add) all.add(k);
  return [...all].slice(-max);
}

// ---- Across machines (the phone) -----------------------------------------

/** A decision on one machine: its thread's row and what it waits on. */
export interface Decision extends HostThread {
  w: Waiting;
  /** decisionKey() with the thread's `hostId/agentId`. */
  id: string;
}

/** The threads on each machine to read for decisions: those that can take
 *  an answer, not `hide` (leads' threads, by threadKey: their chats); and
 *  of those `leads`, the projects' own, whatever they're doing: a desk's
 *  questions stand while its lead works. */
export function toRead(machines: ThreadMachine[], now: number, hide: ReadonlySet<string> = new Set(), leads: ReadonlySet<string> = new Set()): HostThread[] {
  return machines.flatMap((m) =>
    Object.values(m.world.agents)
      .filter((a) => {
        const key = threadKey(m.hostId, a.id);
        return leads.has(key) ? !a.archived && !!a.session_id : canAnswer(a, false, now) && !hide.has(key);
      })
      .map((a) => rowOf(m, a)),
  );
}

/** Every open decision on every machine, in the desktop's order (then the
 *  machines' order): a prompt at once, read or not; a reply once `found`
 *  (by threadKey, read at the thread's current status) says its card asks
 *  you. Without what's put away, and what went to another agent. */
export function decisionsAcross(
  machines: ThreadMachine[],
  found: ReadonlyMap<string, Waiting | null>,
  away: ReadonlySet<string>,
  now: number,
  hide: ReadonlySet<string> = new Set(),
  leads: ReadonlySet<string> = new Set(),
): Decision[] {
  const at = new Map(machines.map((m, i) => [m.hostId, i]));
  return toRead(machines, now, hide, leads)
    .flatMap((row) => {
      const lead = leads.has(row.key);
      if (!lead && machines[at.get(row.hostId)!].given?.has(row.agent.id)) return [];
      const got = found.get(row.key);
      const w = got ? { ...got, agent: row.agent } : row.agent.status === "needs_feedback" ? { ...promptOnly(row.agent), ...(lead ? { lead: { questions: [] } } : {}) } : null;
      const shown = w && withoutPutAway(w, away, row.key);
      return shown ? [{ ...row, w: shown, id: decisionKey(row.key, shown) }] : [];
    })
    .sort((a, b) => byAsked(a.w, b.w) || (at.get(a.hostId) ?? 0) - (at.get(b.hostId) ?? 0) || a.key.localeCompare(b.key));
}

// ---- Waiting now (the tab's badge, Home's count and the app's icon) -------

/** A card waiting longer than this is under Older; a prompt never is. */
export const OLDER_MS = 3 * 3600_000;

/** Messages of a thread that say what it waits on: the reply, what set it
 *  off, and the turns just before. */
export const READ_LAST = 12;

const isOlder = (prompt: boolean, asked: number, now: number) => !prompt && now - asked > OLDER_MS;

/** Of a lead: its questions can be older than what it last said, so its log
 *  is read whole. All a machine keeps of one (transcript.rs, MAX_ENTRIES). */
export const LEAD_LAST = 600;

/** Whether the thread's reply is worth reading for Waiting now: a prompt
 *  counts unread, and a card this old is under Older whatever it says. */
export const readForNow = (a: Agent, now: number) => a.status !== "needs_feedback" && !isOlder(false, a.status_changed_at, now);

/** When a decision leaves Waiting now by itself; 0 for a prompt, which never does. */
export const leavesAt = (d: Pick<Decision, "w" | "agent">) => (d.w.prompt ? 0 : since(d.w) + OLDER_MS + 1);

/** Waiting now (every prompt, and cards asked in the last few hours) and
 *  Older, each in the list's own order, as of `now` (the tab's cut). A card
 *  `kept` stays in Waiting now: one that was there at the last cut with
 *  your hand on it (the phone's nextStay). */
export function triage(list: readonly Decision[], now: number, kept: (d: Decision) => boolean = () => false): { fresh: Decision[]; older: Decision[] } {
  const fresh: Decision[] = [];
  const older: Decision[] = [];
  for (const d of list) (isOlder(d.w.prompt, since(d.w), now) && !kept(d) ? older : fresh).push(d);
  return { fresh, older };
}
