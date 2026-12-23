// What Observatory sends a lead: one send at a time, batched with what already
// waits in its queue, with the lines held for it ahead. Events go only from
// the copy of the app that holds the lead (leadBook.ts), each noted in the
// lead's record before it goes, so two copies never tell it the same news.
import { allCards, type CardLead } from "./cards";
import { deliver, type LeadEvent, type LeadQueue } from "./lead";
import { leadActs, tasksOf } from "./leadActions";
import { claimEvents, holdLines, holdOnce, isMine, machineNow, onRecord, recordOf, refreshRecord, unclaimEvents, withHeldLines, yields } from "./leadBook";
import { digestText } from "./leadDigest";
import { lineFor } from "./leadEventLine";
import { reallyFinished } from "./leadFinishedRunner";
import { handNow } from "./leadHandNow";
import { LEASE_MS, wakeDue } from "./leadRecord";
import { lookAgain, settles, watchWake } from "./leadSettle";
import { keepUntold, untoldFrom } from "./leadSnapshot";
import { oncePerPr, wakes, type Minding } from "./leadWake";
import { editQueued, enqueue } from "./queue";
import { flash, getState, type State } from "./store";
import { rulesOwed } from "./leadDeskStore";
import { deliverLogged, writeTraffic } from "./traffic";
import type { Agent } from "./types";

/** How long after a nudge a lead still waits to hear from the thread. */
const MINDED_MS = 24 * 60 * 60_000;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One send at a time per lead, so a line can't race the one before it. */
const chains = new Map<string, Promise<unknown>>();
let telling = 0;
/** Sends on their way to a lead. */
export const tellingNow = () => telling;
export function inTurn(leadId: string, job: () => Promise<unknown>) {
  telling++;
  const next = (chains.get(leadId) ?? Promise.resolve())
    .then(job)
    .catch((e) => flash(`Couldn't tell the lead: ${errText(e)}`))
    .finally(() => telling--);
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
/** When this run first had each: one from before it started is as new to it. */
const hadAt = new Map<string, number>();
export function missEvents(leadId: string, events: readonly LeadEvent[]) {
  const all = new Map([...(missed.get(leadId) ?? []), ...events].map((e) => [keyOf(e), e]));
  for (const k of all.keys()) if (!hadAt.has(k)) hadAt.set(k, Date.now());
  missed.set(leadId, [...all.values()].slice(-MOST_MISSED));
}
/** Another copy is there and has the lead: it told what's not from just now. */
export function othersTold(leadId: string) {
  const all = missed.get(leadId) ?? [];
  const left = all.filter((e) => Date.now() - (hadAt.get(keyOf(e)) ?? 0) < 2 * LEASE_MS);
  if (left.length) missed.set(leadId, left);
  else missed.delete(leadId);
  settledNews(leadId, all.filter((e) => !left.includes(e)));
}

/** What a lead is still to hear, until its record has it: kept over a serve's restarts. */
const untold = new Map<string, Map<string, LeadEvent>>();
const keep = () => keepUntold([...untold].map(([id, all]) => [id, [...all.values()].slice(-MOST_MISSED)]));
export function newsFor(leadId: string, events: readonly LeadEvent[]) {
  const all = untold.get(leadId) ?? new Map<string, LeadEvent>();
  for (const e of events) all.set(keyOf(e), e);
  untold.set(leadId, all);
  keep();
}
function settledNews(leadId: string, events: readonly LeadEvent[]) {
  const all = untold.get(leadId);
  const had = all?.size;
  for (const e of events) {
    all?.delete(keyOf(e));
    hadAt.delete(keyOf(e));
  }
  if (all?.size !== had) keep();
}
/** What the run before this one hadn't told. */
export function newsLeft() {
  for (const [leadId, events] of untoldFrom()) {
    if (!events.length) continue;
    newsFor(leadId, events);
    missEvents(leadId, events);
  }
}

/** Only an app sees these: reviews are its own, and so may a stuck flag be. It
 *  tells them itself though a serve has the lead; its record keeps them to once. */
export const appsOwn = (leadId: string, e: LeadEvent) => e.kind === "failed" && yields(leadId);
export function missedEvents(): [string, LeadEvent[]][] {
  const out: [string, LeadEvent[]][] = [];
  for (const [leadId, all] of missed) {
    const events = isMine(leadId) ? all : all.filter((e) => appsOwn(leadId, e));
    if (!events.length || Date.now() - (lookedAt.get(leadId) ?? 0) < 5_000) continue;
    lookedAt.set(leadId, Date.now());
    missed.set(leadId, all.filter((e) => !events.includes(e)));
    out.push([leadId, events]);
  }
  return out;
}

/** Tell a lead of events. False when it was stopped meanwhile, or another
 *  copy of the app has it, so nothing went. */
export async function send(leadId: string, all: LeadEvent[], elsewhere = false): Promise<boolean> {
  const went = await sendNow(leadId, all, elsewhere);
  if (went || !running(leadId)) settledNews(leadId, all);
  return went;
}
async function sendNow(leadId: string, all: LeadEvent[], elsewhere: boolean): Promise<boolean> {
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
  const fresh = await claimEvents(leadId, items, elsewhere).catch((e) => {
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
  // Held with a wake of their own, kept in the lead's record beside them.
  await holdLines(leadId, mine.filter((i) => waits || !i.now).map((i) => i.line), waits ? going.map((i) => i.line) : []);
  // Good news goes at the end of its wait, or sooner with something else, from
  // whichever copy has the lead then: it's in the traffic log (S39) from here, once.
  if (waits) await Promise.all(going.map((i) => writeTraffic({ from: i.from, to: leadId, kind: "update", text: i.line })));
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
    // Nobody sees a serve's word that it didn't go: it tries again.
    if (handNow()) missEvents(leadId, again);
    throw e;
  }
}

const running = (leadId: string) => getState().agents[leadId]?.archived === false;

/** Wake a lead with what's held for it, the wait of the good news among it
 *  being over (leadSettle.ts), unless it has gone since with something else
 *  it was sent. Only from the copy that holds the lead, by the record as it
 *  is now; one that can't go yet is looked at again. */
function wakeForHeld(leadId: string) {
  // Stopped for good: what's held goes to the lead it's restarted as (leadBook.ts move()).
  const gone = () => getState().loaded && getState().agents[leadId]?.archived !== false;
  void inTurn(leadId, async () => {
    const lead = getState().agents[leadId];
    if (!getState().loaded || !lead || lead.archived || !isMine(leadId)) return;
    // Out of reach: not a failure to flash, it's tried again.
    if (!(await refreshRecord(leadId))) return;
    if (!isMine(leadId) || !wakeDue(recordOf(leadId), machineNow(leadId))) return;
    // The desk's rules it's owed go along, and are no reason to wake it alone.
    const owed = rulesOwed(leadId).length;
    await withHeldLines(leadId, async (first) => {
      if (!running(leadId) || first.length <= owed) return false;
      await deliver(first, leadQueue(leadId, lead));
      return true;
    });
  }).then(() => gone() || lookAgain(leadId, recordOf(leadId), machineNow(leadId), wakeForHeld));
}
let wakesWatched = false;
/** Start waking leads for what's held once its wait is over: each time a
 *  lead's record is read, here or for anything else. Part of the lead runner
 *  (leadRunner.ts), so a serve's copy of the rules (src/headless/leads.ts)
 *  does it as an app does. */
export function watchHeldWakes() {
  if (wakesWatched) return;
  wakesWatched = true;
  onRecord((leadId, record) => watchWake(leadId, record, machineNow(leadId), wakeForHeld));
}

/** Send lines to a lead, batched with its other [observatory] lines and
 *  whatever was held for its next wake (S150). True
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
    return hasRecord(leadId) ? withHeldLines(leadId, go) : go([]);
  });
}

/** A lead this app runs, a project's or the top one: lines are held for it. */
export const hasRecord = (leadId: string) => !!projectLead(leadId) || getState().prefs.topLead?.agentId === leadId;

/** The lead there now, of one that was restarted. */
export function heirOf(leadId: string): string | null {
  const now = Object.values(allCards()).find((c) => c.lead?.after?.includes(leadId))?.lead?.agentId;
  return now && getState().agents[now] && !getState().agents[now].archived ? now : null;
}

/** Tell a lead something that's told once, by whichever copy is there: held
 *  in its record under `key` first, then sent. True once it has it (or is
 *  gone). A copy that stops in between leaves it held, and the next, trying
 *  the same, sends it. `quiet`: it needn't be woken for it. */
export async function tellNews(leadId: string, key: string, lines: string[], quiet = false): Promise<boolean> {
  const lead = getState().agents[leadId];
  const heir = lead?.archived ? heirOf(leadId) : null;
  if (heir) return tellNews(heir, key, lines, quiet);
  if (!lead || lead.archived) return true;
  // A serve that's been switched off: it's for whoever has the lead next.
  if (!projectLead(leadId)) return !handNow();
  await holdOnce(leadId, key, lines);
  if (quiet) return true;
  const went = await inTurn(leadId, () =>
    withHeldLines(leadId, async (first, unread) => {
      if (unread || !running(leadId)) return false;
      if (first.length) await deliver(first, leadQueue(leadId, lead));
      return true;
    }),
  );
  return went === true || !running(leadId);
}

/** The project a lead runs for, and its card's lead, or null for the top
 *  lead and anything else. */
export function projectLead(leadId: string): { projectId: string; lead: CardLead } | null {
  for (const [projectId, card] of Object.entries(allCards())) if (card.lead?.agentId === leadId) return { projectId, lead: card.lead };
  return null;
}
