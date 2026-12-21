// What Observatory sends a lead: one send at a time, batched with what already
// waits in its queue, with the lines held for it ahead. Events go only from
// the copy of the app that holds the lead (leadBook.ts), each noted in the
// lead's record before it goes, so two copies never tell it the same news.
import { allCards, type CardLead } from "./cards";
import { deliver, type LeadEvent, type LeadQueue } from "./lead";
import { leadActs, tasksOf } from "./leadActions";
import { claimEvents, holdLines, isMine, unclaimEvents, withHeldLines } from "./leadBook";
import { lineFor } from "./leadEventLine";
import { reallyFinished } from "./leadFinishedRunner";
import { LEASE_MS } from "./leadRecord";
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
    enqueue: (text) => enqueue(getState().agents[leadId] ?? lead, text, { stay: true }),
    edit: (id, text) => editQueued(leadId, id, text),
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

/** Events noticed while another copy had the lead, or none yet: that one told
 *  them if it was there. If it had gone, this one does once it has the lead. */
const missed = new Map<string, { at: number; e: LeadEvent }[]>();
export const missEvents = (leadId: string, events: readonly LeadEvent[]) =>
  void missed.set(leadId, [...(missed.get(leadId) ?? []), ...events.map((e) => ({ at: Date.now(), e }))].filter((m) => Date.now() - m.at < 2 * LEASE_MS));
export function missedEvents(): [string, LeadEvent[]][] {
  const out: [string, LeadEvent[]][] = [];
  for (const [leadId, list] of missed) {
    if (!isMine(leadId)) continue;
    missed.delete(leadId);
    const events = list.filter((m) => Date.now() - m.at < 2 * LEASE_MS).map((m) => m.e);
    if (events.length) out.push([leadId, events]);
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
  const items = events.flatMap((e, i) => (lines[i] ? [{ from: e.threadId, line: lines[i], now: wakes(e, minding), key: keyOf(e) }] : []));
  const lead = getState().agents[leadId];
  // Stopped meanwhile: nothing goes.
  if (!lead || lead.archived) return false;
  if (!items.length) return true;
  const fresh = await claimEvents(leadId, items.map((i) => i.key));
  if (!fresh) {
    missEvents(leadId, events.filter((e) => e.kind !== "stalled"));
    return false;
  }
  const mine = items.filter((i) => fresh.has(i.key));
  // What the desk already shows waits for the next line it must act on (S150).
  await holdLines(leadId, mine.filter((i) => !i.now).map((i) => i.line));
  const going = mine.filter((i) => i.now);
  if (!going.length) return true;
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
