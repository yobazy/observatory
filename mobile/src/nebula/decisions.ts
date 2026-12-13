// The Decisions tab's list (S83): every open decision on every reached
// machine, by the rules the desktop's Decisions uses (waiting.ts, shared): a
// thread whose latest reply's card asks you, or one stopped on a prompt in
// its terminal, in the desktop's order, without what you put away. Each
// finished thread's transcript is read once per status change, a few at a
// time, as the desktop's decisions.ts does; the tab, its badge and Home's
// "N decisions waiting" row share this one list.
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { decisionsAcross, putAwayKeys, toRead, waitingFrom, type Decision, type Waiting } from "@shared/nebula/waiting";
import { threadKey } from "@shared/nebula/projectThreads";
import { getApp, subscribe, type AppState } from "./store";
import { machinesOf, type HostMachine } from "./fleet";
import { findLeads } from "./leads";
import { conn } from "./client";
import { PutAway } from "./putAway";
import { track } from "@/metrics/track";
import { sendingTo } from "./outbox";

export type { Decision } from "@shared/nebula/waiting";

const away = new PutAway(AsyncStorage);
/** What each thread waited on, read at its status then: by threadKey. */
const found = new Map<string, { at: number; status: string; got: Waiting | null }>();
/** Threads to read again though their status hasn't moved (a reply can
 *  land without one). */
const reread = new Set<string>();
/** Decisions answered from here: gone at once, while their thread takes it up. */
const gone = new Set<string>();

export interface Decisions {
  list: Decision[];
  /** Every reached machine's threads have been read once. */
  ready: boolean;
  /** The machines counted, for All clear (joy.ts's stepClear). */
  reached: string;
}

let snap: Decisions = { list: [], ready: false, reached: "" };
let lastSig = "";
const listeners = new Set<() => void>();

/** Machines up with their world in: the others' threads can't be answered now. */
const reachedOf = (s: AppState): HostMachine[] => machinesOf(s).filter((m) => s.live[m.hostId]?.socket === "up" && m.world.loaded);

/** The leads' threads, which are their projects' chats (S77), not decisions. */
function leadsOf(s: AppState): Set<string> {
  const out = new Set<string>();
  for (const [id, l] of Object.entries(s.live)) for (const lead of findLeads(l.world, { roster: l.prefs.leadRoster, top: l.prefs.topLead })) out.add(threadKey(id, lead.agentId));
  return out;
}

function publish(ready: boolean) {
  const s = getApp();
  const machines = reachedOf(s);
  const hide = leadsOf(s);
  const now = Date.now();
  const fresh = new Map<string, Waiting | null>();
  for (const row of toRead(machines, now, hide)) {
    const f = found.get(row.key);
    if (f && f.at === row.agent.status_changed_at && f.status === row.agent.status) fresh.set(row.key, f.got);
  }
  const list = decisionsAcross(machines, fresh, away.current, now, hide).filter((d) => !gone.has(d.id));
  const reached = machines.map((m) => m.hostId).join(",");
  // Only a change anyone would see makes a new list.
  const sig = [ready, reached, ...list.map((d) => `${d.id}|${d.agent.name}|${d.agent.alive}|${d.w.card ? d.w.n : d.w.said.length}`)].join("\n");
  if (sig === lastSig) return;
  lastSig = sig;
  snap = { list, ready, reached };
  listeners.forEach((l) => l());
}

let timer: ReturnType<typeof setTimeout> | null = null;
let scanning = false;
let again = false;
let firstDone = false;

async function scan() {
  if (scanning) {
    again = true;
    return;
  }
  scanning = true;
  try {
    const s = getApp();
    const machines = reachedOf(s);
    // Not a machine something is being sent to: a reply's keys go first,
    // not behind a batch of whole transcripts on a slow link (outbox.ts).
    const rows = toRead(machines, Date.now(), leadsOf(s)).filter((r) => !sendingTo(r.hostId));
    const stale = rows.filter((r) => {
      const f = found.get(r.key);
      return !f || f.at !== r.agent.status_changed_at || f.status !== r.agent.status || reread.has(r.key);
    });
    for (const r of rows) reread.delete(r.key);
    publish(firstDone);
    // A few at a time, the list shown after each.
    for (let i = 0; i < stale.length; i += 4) {
      const batch = stale.slice(i, i + 4);
      const got = await Promise.all(batch.map((r) => conn(r.hostId).readTranscript(r.agent, null).catch(() => null)));
      batch.forEach((r, j) => {
        // Unreadable: a prompt still shows; a reply waits for the next read.
        const t = got[j];
        if (t) found.set(r.key, { at: r.agent.status_changed_at, status: r.agent.status, got: waitingFrom(r.agent, t.entries) });
      });
      publish(firstDone);
    }
    if (machines.length) firstDone = true;
    publish(firstDone);
  } finally {
    scanning = false;
    if (again) {
      again = false;
      schedule();
    }
  }
}

function schedule(ms = 300) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void scan();
  }, ms);
}

let started = false;
let lastLive: unknown = null;
function start() {
  if (started) return;
  started = true;
  void away.load();
  away.subscribe(() => publish(snap.ready));
  const changed = () => {
    const { live } = getApp();
    if (live === lastLive) return;
    lastLive = live;
    schedule();
  };
  subscribe(changed);
  changed();
}

function listen(l: () => void) {
  start();
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Every open decision across the machines, as the tab shows it. */
export function useDecisions(): Decisions {
  return useSyncExternalStore(listen, () => snap, () => snap);
}

/** Read again what's listed, and any thread named: for when the tab comes
 *  on screen, a pull, and now and then while it's open. */
export function recheck(keys: string[] = []) {
  for (const d of snap.list) reread.add(d.key);
  for (const k of keys) reread.add(k);
  schedule(0);
}

/** Answered from here: it goes from the list at once. */
export function answered(d: Decision) {
  gone.add(d.id);
  publish(snap.ready);
}

/** Put away, as the desktop's Put away: it stays away (kept on the phone)
 *  until its thread asks something new. */
export function putAway(d: Decision) {
  void away.add(putAwayKeys(d.key, d.w));
  track("action", "decision.put_away", { kind: d.w.prompt ? "prompt" : "card" }, d.hostId);
}
