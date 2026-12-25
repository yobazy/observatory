// Which threads wait on you to decide something, kept up to date as their
// turns end, for Decisions (Inbox.tsx) and the count on its sidebar entry.
// Each thread's transcript is read again only when its status changes.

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
import type { Agent } from "./types";
// What waits on you, which threads can take an answer, their order and what
// you put away are shared with the phone's Decisions (S83).
import { byWaiting, canAnswer, readPutAway, waitingFrom, withPutAway, withoutPutAway, type Waiting } from "./waiting";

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
  // A lead is its project's chat (S29), not a thread to answer here.
  return threadAgents(s)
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

async function scan() {
  if (scanning) {
    again = true;
    return;
  }
  scanning = true;
  try {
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
  const next = now.flatMap((a) => {
    // What went to another agent is that agent's to act on (S194).
    if (answersAgent(getState(), a)) return [];
    const w = fresh(a);
    const shown = w && withoutPutAway({ ...w, agent: agents[a.id] ?? w.agent }, away);
    return shown ? [shown] : [];
  });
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

/** Whether the list is whole: until then more may come above what's in it. */
export function useReadOnce(): boolean {
  return useSyncExternalStore(listen, () => readOnce);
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
