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
// takes back its held answer. Round 3: Waiting now and Older are worked out
// from one moment shared by the tab, its badge and Home (`recut`), so they
// agree; a card leaves Waiting now only at a new cut, and not while your
// hand is on it (a tap, a held answer, one Sending or Not sent); nothing
// moves into it on a tap. The app going to the background pauses what's
// held and keeps it, so a card whose app was closed meanwhile comes back
// with its picks on it and says it wasn't sent.
import { useMemo, useSyncExternalStore } from "react";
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
import { keeps, laterOf, markUnsent, pauseAll, resumeAll, undoLater, type Keep } from "./laterSend";
import { nextStay, triage } from "./decisionView";
import { answering, setTaps, tapsOf } from "./cardPicks";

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

/** Answers held with Undo while the app was away, for their cards if it's
 *  closed before it comes back. */
export const HELD_KEY = "observatory.decisions.held";

// Away, what's held waits (iOS may suspend the app mid-countdown, and
// sending it then would take Undo away); back, it counts down again.
let wentAway = false;
/** How long coming back waits for a held answer's machine before its
 *  countdown goes on anyway (the outbox then holds it until it's back). */
export const BACK_WAIT_MS = 15_000;
let backTimer: ReturnType<typeof setInterval> | null = null;
const stopBack = () => {
  if (backTimer) clearInterval(backTimer);
  backTimer = null;
};
/** Back from the background the sockets reconnect first, and a card shows
 *  only once its machine is in: count down again from then, so its Undo is
 *  there to see. */
function resumeWhenBack() {
  stopBack();
  const t0 = Date.now();
  const tick = () => {
    const up = new Set(reachedOf(getApp()).map((m) => m.hostId));
    if (keeps().some((k) => !up.has(k.key.slice(0, k.key.indexOf("/")))) && Date.now() - t0 < BACK_WAIT_MS) return;
    stopBack();
    resumeAll();
  };
  backTimer = setInterval(tick, 250);
  tick();
}
RNAppState.addEventListener("change", (st) => {
  if (st === "background") {
    stopBack();
    pauseAll();
    const k = keeps();
    if (k.length) void AsyncStorage.setItem(HELD_KEY, JSON.stringify(k)).catch(() => {});
    wentAway = k.length > 0;
  } else if (st === "active") {
    resumeWhenBack();
    // Only what this run kept: one from a closed run is loadUnsent's.
    if (wentAway) void AsyncStorage.removeItem(HELD_KEY).catch(() => {});
    wentAway = false;
  }
});

/** At launch: answers that were held when the app was closed never went.
 *  Their picks go back on their cards, which say they weren't sent. */
export async function loadUnsent(): Promise<void> {
  const raw = await AsyncStorage.getItem(HELD_KEY).catch(() => null);
  if (!raw) return;
  let ks: Keep[] = [];
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) ks = v.filter((k): k is Keep => !!k && typeof k.id === "string" && typeof k.key === "string" && typeof k.n === "number" && !!k.picks && typeof k.picks === "object");
  } catch {}
  for (const k of ks) if (!tapsOf(k.key) && !laterOf(k.id)) setTaps(k.key, k.n, k.picks);
  markUnsent(ks.map((k) => k.id));
  void AsyncStorage.removeItem(HELD_KEY).catch(() => {});
}

/** When Waiting now and Older were last worked out, and the cards kept in
 *  Waiting now then though they'd waited longer. */
let cutAt = Date.now();
let stay: ReadonlySet<string> = new Set();
let cutSnap = { cut: cutAt, stay };
const cutSubs = new Set<() => void>();

/** Your hand is on it: tapped, its answer held, or Sending or Not sent. */
const handOn = (d: Decision) => tapsOf(d.key)?.n === d.w.n || !!laterOf(d.id) || answering(d.hostId, d.agent.id, d.w.n);

/** Work out Waiting now and Older again, from `at`: on coming to the tab, on
 *  a pull, and off the tab every few minutes and on coming back to the app. */
export function recut(at = Date.now()) {
  stay = nextStay(snap.list, cutAt, stay, handOn);
  cutAt = at;
  cutSnap = { cut: cutAt, stay };
  cutSubs.forEach((f) => f());
}

/** The cut the tab, its badge and Home share. */
export function useCut(): { cut: number; stay: ReadonlySet<string> } {
  return useSyncExternalStore(
    (f) => (cutSubs.add(f), () => void cutSubs.delete(f)),
    () => cutSnap,
    () => cutSnap,
  );
}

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
  void loadUnsent();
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
    // Off the tab, what's Older moves on with the clock.
    if (active && !shown) recut();
  });
  setInterval(() => !shown && recut(), 5 * 60_000);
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
 *  counted. From the cut the tab shows, so the two agree. */
export function useWaitingNow(): number {
  const { list } = useDecisions();
  const { cut, stay } = useCut();
  return useMemo(() => triage(list, cut, (d) => stay.has(d.id)).fresh.length, [list, cut, stay]);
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
