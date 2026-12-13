// The Decisions tab's list (S83): every open decision on every reached
// machine, by the rules the desktop's Decisions uses (waiting.ts, shared): a
// thread whose latest reply's card asks you, or one stopped on a prompt in
// its terminal, in the desktop's order, without what you put away. Each
// finished thread is read once per status change, as the desktop's
// decisions.ts does, and only its newest messages, then only what came
// since (decisionReads.ts); again on coming to the tab and on a pull, for a
// reply that landed without a status change. Each machine's reads go one
// or two at a time, and wait while something is being sent to it or the
// app is in the background. The tab, its badge and Home's "N decisions
// waiting" row share this one list. Round 1: what each thread waited on is
// kept between launches (foundCache.ts), so the cards are there as soon as
// their machine's threads are, and only threads that moved are read.
// Round 2: the badge and Home count only Waiting now; putting a card away
// takes back its held answer; the app going to the background sends what's
// held at once (laterSend.ts).
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState as RNAppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { decisionsAcross, putAwayKeys, toRead, type Decision, type Waiting } from "@shared/nebula/waiting";
import { threadKey, type HostThread } from "@shared/nebula/projectThreads";
import { getApp, subscribe, type AppState } from "./store";
import { machinesOf, type HostMachine } from "./fleet";
import { findLeads } from "./leads";
import { conn } from "./client";
import { PutAway } from "./putAway";
import { track } from "@/metrics/track";
import { sendingTo } from "./outbox";
import { inLanes, ThreadReads } from "./decisionReads";
import { FOUND_KEY, packFound, unpackFound, type Found } from "./foundCache";
import { sendAllNow, undoLater } from "./laterSend";
import { triage } from "./decisionView";

export type { Decision } from "@shared/nebula/waiting";

const away = new PutAway(AsyncStorage);
/** What each thread waited on, read at its status then: by threadKey. */
const found = new Map<string, Found>();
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

const reads = new ThreadReads((hostId, agent, from, win) => conn(hostId).readTranscript(agent, from, win));

/** The tab is on screen. Off it, only a thread whose status moved is read
 *  (for the badge and Home's count), one at a time. */
let shown = false;

/** Reads at once on one machine: two where each is a few messages and the
 *  tab is open, else one (a whole log on an older server, or before it's
 *  known). */
const lanesOf = (hostId: string) => (shown && reads.tails.get(hostId) ? 2 : 1);

let active = RNAppState.currentState === "active";
/** Not now for this machine: a reply's keys go first, not behind reads on
 *  a slow link (outbox.ts), and nothing is read in the background. */
const held = (hostId: string) => !active || sendingTo(hostId);

let timer: ReturnType<typeof setTimeout> | null = null;
let scanning = false;
let again = false;
let firstDone = false;

/** Read `rows` of one machine, `lanesOf` at a time; false when it was
 *  held back before the end. */
function readMachine(hostId: string, rows: HostThread[]): Promise<boolean> {
  return inLanes(rows, lanesOf(hostId), () => held(hostId), async (r) => {
    const f = found.get(r.key);
    const changed = !f || f.at !== r.agent.status_changed_at || f.status !== r.agent.status;
    const got = await reads.waiting(hostId, r.key, r.agent, changed).catch(() => undefined);
    // Unreadable: a prompt still shows; a reply waits for the next read.
    if (got !== undefined) {
      found.set(r.key, { at: r.agent.status_changed_at, status: r.agent.status, got });
      reread.delete(r.key);
      keepSoon();
    }
    publish(firstDone);
  });
}

async function scan() {
  if (scanning) {
    again = true;
    return;
  }
  scanning = true;
  let later = false;
  try {
    await kept;
    const s = getApp();
    const machines = reachedOf(s);
    const rows = toRead(machines, Date.now(), leadsOf(s));
    reads.keepOnly(new Set(rows.map((r) => r.key)));
    const stale = rows.filter((r) => {
      const f = found.get(r.key);
      return !f || f.at !== r.agent.status_changed_at || f.status !== r.agent.status || reread.has(r.key);
    });
    publish(firstDone);
    const by = new Map<string, HostThread[]>();
    for (const r of stale) by.set(r.hostId, [...(by.get(r.hostId) ?? []), r]);
    // The machines side by side, each at its own pace.
    const done = await Promise.all([...by].map(([hostId, list]) => readMachine(hostId, list)));
    later = done.includes(false);
    if (machines.length) firstDone = true;
    publish(firstDone);
  } finally {
    scanning = false;
    if (again) {
      again = false;
      schedule();
    } else if (later) schedule(HELD_MS);
  }
}

/** How soon a machine held back is looked at again. */
const HELD_MS = 2_000;

function schedule(ms = 300) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void scan();
  }, ms);
}

/** What was kept from the last launch, read once before the first scan. */
let kept: Promise<void> = Promise.resolve();
let keepTimer: ReturnType<typeof setTimeout> | null = null;
/** Store what each thread waits on, a moment after the reads settle. */
function keepSoon() {
  if (keepTimer) return;
  keepTimer = setTimeout(() => {
    keepTimer = null;
    void AsyncStorage.setItem(FOUND_KEY, packFound(found)).catch(() => {});
  }, 1_500);
}

// Answers held with Undo go now when the app goes to the background: iOS
// may suspend it before their Undo runs out, and you tapped Send.
RNAppState.addEventListener("change", (st) => {
  if (st === "background") sendAllNow();
});

let started = false;
let lastLive: unknown = null;
function start() {
  if (started) return;
  started = true;
  void away.load();
  kept = AsyncStorage.getItem(FOUND_KEY).then(
    (raw) => {
      for (const [k, f] of unpackFound(raw)) if (!found.has(k)) found.set(k, f);
      publish(snap.ready);
    },
    () => {},
  );
  away.subscribe(() => publish(snap.ready));
  const changed = () => {
    const { live } = getApp();
    if (live === lastLive) return;
    lastLive = live;
    schedule();
  };
  subscribe(changed);
  changed();
  RNAppState.addEventListener("change", (st) => {
    active = st === "active";
    if (active) schedule();
  });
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

/** How many wait now (every prompt, and cards from the last few hours):
 *  the tab's badge and Home's "N decisions waiting", where Older isn't
 *  counted. Looked at again every few minutes and on coming back. */
export function useWaitingNow(): number {
  const { list } = useDecisions();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5 * 60_000);
    const sub = RNAppState.addEventListener("change", (st) => st === "active" && setNow(Date.now()));
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, []);
  return useMemo(() => triage(list, now).fresh.length, [list, now]);
}

/** Read again what's listed (only what came since), and any thread named:
 *  for when the tab comes on screen and a pull. */
export function recheck(keys: string[] = []) {
  for (const d of snap.list) reread.add(d.key);
  for (const k of keys) reread.add(k);
  schedule(0);
}

/** The tab came on screen (true) or went (false). */
export function setShown(on: boolean) {
  shown = on;
}

/** Answered from here: it goes from the list at once. */
export function answered(d: Decision) {
  gone.add(d.id);
  publish(snap.ready);
}

/** Put away, as the desktop's Put away: it stays away (kept on the phone)
 *  until its thread asks something new. */
export function putAway(d: Decision) {
  // An answer held with Undo doesn't go once its card is put away.
  undoLater(d.id);
  void away.add(putAwayKeys(d.key, d.w));
  track("action", "decision.put_away", { kind: d.w.prompt ? "prompt" : "card" }, d.hostId);
}

/** Put these away at once ("older than a day"); the keys, for Undo. */
export function putAwayAll(ds: readonly Decision[]): string[] {
  for (const d of ds) undoLater(d.id);
  const keys = ds.flatMap((d) => putAwayKeys(d.key, d.w));
  void away.add(keys);
  return keys;
}

/** Undo a put-away: they're listed again. */
export function bringBack(keys: readonly string[]) {
  void away.remove(keys);
}
