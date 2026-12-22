// What Observatory sends a lead: one send at a time, batched with what already
// waits in its queue, with the lines held for it ahead. Events go only from
// the copy of the app that holds the lead (leadBook.ts), each noted in the
// lead's record before it goes, so two copies never tell it the same news.
import { allCards, type CardLead } from "./cards";
import { deliver, type LeadEvent, type LeadQueue } from "./lead";
import { leadActs, tasksOf } from "./leadActions";
import { claimEvents, holdLines, isMine, recordOf, unclaimEvents, withHeldLines } from "./leadBook";
import { digestText } from "./leadDigest";
import { lineFor } from "./leadEventLine";
import { reallyFinished } from "./leadFinishedRunner";
import { LEASE_MS } from "./leadRecord";
import { resumeSettles, settleLater, settles, type Wake } from "./leadSettle";
import { oncePerPr, wakes, type Minding } from "./leadWake";
import { editQueued, enqueue } from "./queue";
import { flash, getState, type State } from "./store";
import { deliverLogged } from "./traffic";
import type { Agent } from "./types";

/** How long after a nudge a lead still waits to hear from the thread. */
const MINDED_MS = 24 * 60 * 60_000;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One send at a time per lead, so a line can't race the one before it. */
const chains = new Map<string, Promise<unknown>>();
export function inTurn(leadId: string, job: () => Promise<unknown>) {
  const next = (chains.get(leadId) ?? Promise.resolve()).then(job).catch((e) => flash(`Couldn't tell the lead: ${errText(e)}`));
  chains.set(leadId, next);
  return next;
}

/** A lead's side of queue.ts, for deliver(). */
export function leadQueue(leadId: string, lead: Agent): LeadQueue {
  return {
    last: () => {
      const q = getState().queue[leadId] ?? [];
      return q[q.length - 1] ?? null;
    },
    // Digested as they go (leadDigest.ts), with what already waits there:
    // one line per thread, however many piled up while it was busy.
    enqueue: (text) => enqueue(getState().agents[leadId] ?? lead, digestText(text), { stay: true }),
    edit: (id, text) => editQueued(leadId, id, digestText(text)),
  };
}

/** What tells one event of a kind from the next about the same thread or PR,
 *  the same in every copy of the app. */
export function markOf(s: Pick<State, "agents" | "prs">, e: LeadEvent): string {
  const a = s.agents[e.threadId];
  const p = a && s.prs[a.worktree_id];
  const pr = p?.kind === "found" ? p.pr : null;
  if (e.kind === "PR opened") return `${pr?.number ?? ""}`;
  return e.pr !== undefined ? `${pr?.headOid ?? ""}` : `${a?.status_changed_at ?? ""}`;
}
/** One per PR, whichever of its threads raised it. */
const keyOf = (e: LeadEvent) => `${e.kind}|${e.pr !== undefined ? `#${e.pr}` : e.threadId}|${e.mark ?? markOf(getState(), e)}`;

/** Events noticed while this copy couldn't tell them: another had the lead,
 *  or its record was out of reach. They go once this one has the lead, but
 *  for those another copy told. The latest of each. */
const missed = new Map<string, LeadEvent[]>();
const lookedAt = new Map<string, number>();
const MOST_MISSED = 100;
export function missEvents(leadId: string, events: readonly LeadEvent[]) {
  const all = new Map([...(missed.get(leadId) ?? []), ...events].map((e) => [keyOf(e), e]));
  missed.set(leadId, [...all.values()].slice(-MOST_MISSED));
}
/** Another copy is there and has the lead: it told what's not from just now. */
export function othersTold(leadId: string) {
  const left = (missed.get(leadId) ?? []).filter((e) => Date.now() - (e.at ?? 0) < 2 * LEASE_MS);
  if (left.length) missed.set(leadId, left);
  else missed.delete(leadId);
}
export function missedEvents(): [string, LeadEvent[]][] {
  const out: [string, LeadEvent[]][] = [];
  for (const [leadId, events] of missed) {
    if (!isMine(leadId) || Date.now() - (lookedAt.get(leadId) ?? 0) < 5_000) continue;
    lookedAt.set(leadId, Date.now());
    missed.delete(leadId);
    out.push([leadId, events]);
  }
  return out;
}

/** Tell a lead of events. False when it was stopped meanwhile, or another
 *  copy of the app has it, so nothing went. */
export async function send(leadId: string, all: LeadEvent[]) {
  const started = tasksOf(getState().worktrees[getState().agents[leadId]?.worktree_id ?? ""]?.project_id ?? "");
  const since = Date.now() - MINDED_MS;
  const minding: Minding = {
    started: (id) => started.some((t) => t.agentId === id),
    nudged: (id) => leadActs().nudges.some((n) => n.leadId === leadId && n.agentId === id && n.at >= since),
  };
  const events = oncePerPr(await reallyFinished(all));
  const lines = await Promise.all(events.map((e) => lineFor(e).catch(() => null)));
  const items = events.flatMap((e, i) => (lines[i] ? [{ from: e.threadId, line: lines[i], now: wakes(e, minding), soft: settles(e.kind), key: keyOf(e), ago: e.at === undefined ? Infinity : Date.now() - e.at }] : []));
  const lead = getState().agents[leadId];
  // Stopped meanwhile: nothing goes.
  if (!lead || lead.archived) return false;
  if (!items.length) return true;
  // A stall is tried again by stallNews.ts; the rest here, once it can be noted.
  const again = events.filter((e) => e.kind !== "stalled");
  const fresh = await claimEvents(leadId, items).catch((e) => {
    missEvents(leadId, again);
    if (again.length < events.length) throw e;
    return null;
  });
  if (!fresh) {
    missEvents(leadId, again);
    return false;
  }
  const mine = items.filter((i) => fresh.has(i.key));
  // What the desk already shows waits for the next line it must act on (S150).
  const going = mine.filter((i) => i.now);
  // Only good news: it waits a moment for the rest of its burst (leadSettle.ts).
  const waits = going.length > 0 && going.every((i) => i.soft);
  await holdLines(leadId, mine.filter((i) => waits || !i.now).map((i) => i.line));
  if (waits) settleLater(leadId, going.map((i) => i.line), wakeForHeld);
  if (!going.length || waits) return true;
  try {
    return await withHeldLines(leadId, async (first) => {
      if (!running(leadId)) return false;
      // Each line goes in the traffic log too (S39), from its thread.
      await deliverLogged(leadId, [...first.map((line) => ({ from: null, line })), ...going], leadQueue(leadId, lead));
      return true;
    });
  } catch (e) {
    await unclaimEvents(leadId, new Set(going.map((i) => i.key)));
    throw e;
  }
}

const running = (leadId: string) => getState().agents[leadId]?.archived === false;

/** Wake a lead for lines that were held for it, unless they've gone since
 *  with something else it was sent. One restarted meanwhile: the lead its
 *  project has now, which was handed the lines. */
const wakeForHeld: Wake = (was, lines) => {
  const s = getState();
  if (!s.loaded) return Promise.resolve("later");
  const old = s.agents[was];
  const leadId = old && !old.archived ? was : (allCards()[s.worktrees[old?.worktree_id ?? ""]?.project_id ?? ""]?.lead?.agentId ?? was);
  let went: boolean | "later" = "later";
  return inTurn(leadId, async () => {
    const lead = getState().agents[leadId];
    if (!lead || lead.archived) return void (went = false);
    // Its record isn't read yet, or another copy has it for now.
    const record = recordOf(leadId);
    if (!record || !isMine(leadId)) return;
    if (!lines.some((l) => record.held.includes(l))) return void (went = false);
    const how = await withHeldLines(leadId, async (first) => {
      if (!running(leadId) || !first.length) return false;
      await deliver(first, leadQueue(leadId, lead));
      return true;
    });
    if (how) went = true;
  }).then(() => went);
};
/** Take up the waits from before a restart (from the lead runner's window). */
export const resumeWaits = () => resumeSettles(wakeForHeld);

/** Send lines to a lead, batched with its other [observatory] lines and,
 *  for a project's lead, whatever was held for its next wake (S150). True
 *  once they've gone or wait in its queue; a failure is flashed. */
export function tell(leadId: string, lines: string[]): Promise<unknown> {
  if (!lines.length) return Promise.resolve(true);
  return inTurn(leadId, async () => {
    const lead = getState().agents[leadId];
    if (!lead || lead.archived) return false;
    const go = async (first: string[]) => {
      if (!running(leadId)) return false;
      await deliver([...first, ...lines], leadQueue(leadId, lead));
      return true;
    };
    return projectLead(leadId) ? withHeldLines(leadId, go) : go([]);
  });
}

/** The project a lead runs for, and its card's lead, or null for the top
 *  lead and anything else. */
export function projectLead(leadId: string): { projectId: string; lead: CardLead } | null {
  for (const [projectId, card] of Object.entries(allCards())) if (card.lead?.agentId === leadId) return { projectId, lead: card.lead };
  return null;
}
