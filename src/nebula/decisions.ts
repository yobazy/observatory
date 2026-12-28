// Which threads wait on you to decide something, kept up to date as their
// turns end, for Decisions (Inbox.tsx) and the count on its sidebar entry.
// Each thread's transcript is read again only when its status changes. A
// project's lead is listed by what's open on its desk (leadWaiting.ts), which
// leadCalls.ts keeps read (on the web, which runs none of that, this does).

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { stoodIn } from "./pane";
import { answersAgent, learnedMore } from "./given";
import { getState, subscribe, threadAgents } from "./store";
import { tellAway } from "./tellAway";
import { type Card } from "./replycard";
import { pendingCard } from "./openDecisions";
import type { Transcript } from "./transcript";
import { IS_WEB } from "../web/platform";
import type { Agent } from "./types";
// What waits on you, which threads can take an answer, their order and what
// you put away are shared with the phone's Decisions (S83).
import { projectLeads } from "./leadCalls";
import { deskRecord, noteDesk, onDesks, waitingOnYou } from "./leadDeskStore";
import { leadWaiting } from "./leadWaiting";
import { byAsked, byWaiting, canAnswer, readPutAway, waitingFrom, withPutAway, withoutPutAway, type Waiting } from "./waiting";

export type { Waiting } from "./waiting";

/** Earlier replies whose open decisions you put away, as "agent:entry", so
 *  they stay away the next time. */
const PUT_AWAY = "observatory.decisions.putAway";
export function putAway(): Set<string> {
  try {
    return readPutAway(localStorage.getItem(PUT_AWAY));
  } catch {
    return new Set();
  }
}
export function keepPutAway(agentId: string, entry: number) {
  try {
    localStorage.setItem(PUT_AWAY, JSON.stringify(withPutAway(putAway(), [`${agentId}:${entry}`])));
  } catch {
    // Private mode or full: put away for this visit only.
  }
  tellAway(agentId, entry);
  // Applied as the list is built, so a read under way can't bring it back.
  schedule();
}

/** A thread's transcript as it reads now; null when it can't be read. */
export async function transcriptOf(agent: Agent): Promise<Transcript | null> {
  // A replayed moment's thread (`scripts/drive replay`) reads as it did then.
  return (
    stoodIn(agent.id) ??
    (isPreview()
      ? (await import("./mock")).mockTranscript(getState(), agent.id)
      : await invoke<Transcript | null>("thread_transcript", { session: agent.session_id, from: null, kind: agent.kind }).catch(() => null))
  );
}

/** What the thread asks you now, read fresh, to check an answer against
 *  just before it goes: its latest reply's card, or null when it asks
 *  nothing. Undefined when the thread can't be read. */
export async function askingNow(agent: Agent): Promise<{ n: number; card: Card } | null | undefined> {
  const t = await transcriptOf(agent);
  if (!t) return undefined;
  const got = pendingCard(t.entries);
  return got && { n: got.n, card: got.card };
}

/** What a lead has open on its desk, but for what you've just answered. */
function onDesk(agent: Agent): Waiting | null {
  const queued = !!getState().queue[agent.id]?.length;
  return agent.archived || !agent.session_id ? null : leadWaiting(agent, waitingOnYou(deskRecord(agent.id), queued).open);
}

/** The same with its log read fresh, to check an answer against just before
 *  it goes. Undefined when it can't be read. */
export async function leadAsksNow(agent: Agent): Promise<Waiting | null | undefined> {
  const t = await transcriptOf(agent);
  if (!t) return undefined;
  noteDesk(agent.id, t.entries);
  return onDesk(getState().agents[agent.id] ?? agent);
}

async function waitingOn(agent: Agent): Promise<Waiting | null> {
  const t = await transcriptOf(agent);
  return waitingFrom(agent, t?.entries ?? []);
}

/** Threads that can take an answer now (waiting.ts), waiting on a prompt
 *  first. */
function idle(): Agent[] {
  const s = getState();
  const { queue } = s;
  const now = Date.now();
  // A lead's log is read for its desk; here only when it's at a prompt.
  return [...threadAgents(s), ...projectLeads(s).filter((a) => a.status === "needs_feedback")]
    .filter((a) => canAnswer(a, !!queue[a.id]?.length, now))
    .sort(byWaiting);
}

const found = new Map<string, { at: number; status: Agent["status"]; got: Waiting | null }>();
let list: Waiting[] | null = null;
/** Every thread there was at launch has been read once. */
let readOnce = false;
/** Threads to read again though their status hasn't moved: a reply can land
 *  without one (a "! cmd" turn, a quick turn the daemon missed), and a card
 *  read before it would stay up as if you'd sent nothing. */
const reread = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let scanning = false;
let again = false;

/** Each lead's status when its desk was last read here, on the web. */
const desksRead = new Map<string, string>();
/** Its last reply can reach the log after the thread shows finished. */
const LANDS_MS = 4_000;

async function readDesks() {
  const stale = projectLeads().filter((a) => a.session_id && (reread.has(a.id) || desksRead.get(a.id) !== `${a.status}|${a.status_changed_at}`));
  await Promise.all(
    stale.map(async (a) => {
      const stamp = `${a.status}|${a.status_changed_at}`;
      const moved = desksRead.get(a.id) !== stamp;
      const t = await transcriptOf(a).catch(() => null);
      if (!t) return;
      noteDesk(a.id, t.entries);
      desksRead.set(a.id, stamp);
      if (moved) setTimeout(() => (reread.add(a.id), schedule()), LANDS_MS);
    }),
  );
}

async function scan() {
  if (scanning) {
    again = true;
    return;
  }
  scanning = true;
  try {
    if (IS_WEB) await readDesks();
    const now = idle();
    const stale = now.filter((a) => {
      const f = found.get(a.id);
      return !f || f.at !== a.status_changed_at || f.status !== a.status || reread.has(a.id);
    });
    reread.clear();
    // A few at a time, the list shown after each: at launch every recent
    // finished thread is read once.
    publish(now, stale.length > 0);
    for (let i = 0; i < stale.length; i += 4) {
      const batch = stale.slice(i, i + 4);
      const got = await Promise.all(batch.map((a) => waitingOn(a).catch(() => null)));
      batch.forEach((a, j) => found.set(a.id, { at: a.status_changed_at, status: a.status, got: got[j] }));
      // What a reply asks says whose news it is.
      learnedMore();
      publish(now, i + 4 < stale.length);
    }
    // Kept for a thread that's only cut off for now, so it isn't read again
    // when it comes back; dropped once the thread is gone.
    const agents = getState().agents;
    for (const id of found.keys()) if (!agents[id]) found.delete(id);
  } finally {
    scanning = false;
    if (again) {
      again = false;
      schedule();
    }
  }
}

/** The list as far as it's read, each with its agent as it is now. Stays
 *  null (a dash on the sidebar) until the first read has something. */
function publish(now: Agent[], partial: boolean) {
  const agents = getState().agents;
  const away = putAway();
  const fresh = (a: Agent) => {
    const f = found.get(a.id);
    return f && f.at === a.status_changed_at && f.status === a.status ? f.got : null;
  };
  const leads = projectLeads();
  const isLead = new Set(leads.map((a) => a.id));
  const next = [
    ...now.flatMap((a) => {
      // What went to another agent is that agent's to act on (S194).
      if (!isLead.has(a.id) && answersAgent(getState(), a)) return [];
      // Its prompt was answered while the others were being read: its desk has it now.
      if (isLead.has(a.id) && agents[a.id]?.status !== "needs_feedback") return [];
      const w = fresh(a);
      const shown = w && withoutPutAway({ ...w, agent: agents[a.id] ?? w.agent, ...(isLead.has(a.id) ? { lead: { questions: [] } } : {}) }, away);
      return shown ? [shown] : [];
    }),
    ...leads.flatMap((a) => (a.status === "needs_feedback" ? [] : (onDesk(a) ?? []))),
  ].sort(byAsked);
  readOnce ||= !partial;
  if (partial && list === null && !next.length) return;
  list = next;
  listeners.forEach((l) => l());
}

/** How far back recheck() looks: threads that moved this recently. */
const RECHECK_MS = 6 * 3600_000;

/** Read again the threads waiting on you, the ones that moved lately and
 *  any named, so Decisions shows their latest reply. For when it opens, and
 *  now and then while it's open. */
export function recheck(ids: string[] = []) {
  const since = Date.now() - RECHECK_MS;
  const waiting = new Set([...(list ?? []).map((w) => w.agent.id), ...ids]);
  if (IS_WEB) for (const a of projectLeads()) reread.add(a.id);
  for (const a of idle()) if (waiting.has(a.id) || a.status_changed_at > since) reread.add(a.id);
  if (reread.size) schedule();
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void scan();
  }, 300);
}

let lastAgents: unknown = null;
let lastQueue: unknown = null;
let lastFlags: unknown = null;
let started = false;
function start() {
  if (started) return;
  started = true;
  const changed = () => {
    const { agents, queue, loaded, prefs } = getState();
    // Before the daemon's first list there's nothing to count.
    if (!loaded || (agents === lastAgents && queue === lastQueue && prefs.followUps === lastFlags)) return;
    lastAgents = agents;
    lastQueue = queue;
    lastFlags = prefs.followUps;
    schedule();
  };
  subscribe(changed);
  onDesks(() => getState().loaded && publish(idle(), !readOnce));
  changed();
}

function listen(l: () => void) {
  start();
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Every thread waiting on you, newest first; null until the first read. */
export function useWaiting(): Waiting[] | null {
  return useSyncExternalStore(listen, () => list);
}

/** What the list has thread `id` down for: a question in its reply (or on a
 *  lead's desk), or a prompt in its terminal. Null when it isn't listed. */
export function listedFor(id: string): "card" | "prompt" | null {
  const w = list?.find((x) => x.agent.id === id);
  return w ? (w.prompt ? "prompt" : "card") : null;
}

/** Whether `agent`'s latest reply waits on you to decide something, as
 *  Decisions has it: null until its turn as it stands has been read. One
 *  Decisions doesn't read (quiet two weeks, an answer queued) asks nothing. */
export function asksNow(agent: Agent): boolean | null {
  const s = getState();
  if (!canAnswer(agent, !!s.queue[agent.id]?.length, Date.now())) return false;
  const f = found.get(agent.id);
  if (!list || !f || f.at !== agent.status_changed_at || f.status !== agent.status) return null;
  // By its reply, not the list: what went to another agent isn't listed, and
  // what clears finished threads away still has to know it left something.
  return !!f.got && !!withoutPutAway({ ...f.got, agent }, putAway());
}

/** asksNow, kept up to date as Decisions reads. */
export function useAsks(agent: Agent): boolean | null {
  useWaiting();
  return asksNow(agent);
}
