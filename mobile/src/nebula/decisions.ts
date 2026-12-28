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
// with its picks on it and says it wasn't sent. Final review: what's held
// is kept on the phone as it changes, not only on going to the background
// (killed from the app switcher, the app never gets there); back, each
// machine's held answers wait for it, then count down only if their card
// is still listed, else go back on their card as Not sent. A project's
// lead is one card, of what's open on its desk (leadWaiting.ts).
import { useMemo } from "react";
import { AppState as RNAppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { wordingOf, type DeskQuestion } from "@shared/nebula/leadDesk";
import { leadWaiting, movePicks } from "@shared/nebula/leadWaiting";
import { decisionsAcross, putAwayKeys, toRead, withoutPutAway, type Decision, type Waiting } from "@shared/nebula/waiting";
import { threadKey, type HostThread } from "@shared/nebula/projectThreads";
import { getApp, online, subscribe, type AppState } from "./store";
import { machinesOf, type HostMachine } from "./fleet";
import { findLeads } from "./leads";
import { conn } from "./client";
import { PutAway } from "./putAway";
import { keepAwayIn, tellAway } from "./awaySync";
import { track } from "@/metrics/track";
import { sendingTo } from "./outbox";
import { wentAway } from "./answersAway";
import { beforeAway } from "./beforeAway";
import { settled as repliesIn } from "./outboxAway";
import { inLanes, ThreadReads } from "./decisionReads";
import { FOUND_KEY, packFound, unpackFound, type Found } from "./foundCache";
import { BACK_MS, dropLater, heldWords, keeps, laterOf, markUnsent, onHeld, pauseAll, pausedOnes, resume, sendNow, undoLater, UNDO_READER_MS, type Keep } from "./laterSend";
import { announce, screenReaderOn } from "./toast";
import { nextStay, triage } from "./decisionView";
import { answering, setTaps, tapsOf } from "./cardPicks";
import { useGated } from "./asleep";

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

/** The leads' threads, which are their chats (S77), not decisions; `leads`,
 *  the projects' own, whose desks are. */
function leadsOf(s: AppState): { hide: Set<string>; leads: Set<string> } {
  const hide = new Set<string>();
  const leads = new Set<string>();
  for (const [id, l] of Object.entries(s.live))
    for (const lead of findLeads(l.world, { roster: l.prefs.leadRoster, top: l.prefs.topLead })) {
      hide.add(threadKey(id, lead.agentId));
      if (lead.projectId !== null) leads.add(threadKey(id, lead.agentId));
    }
  return { hide, leads };
}

/** Questions on a lead's desk answered from here, by lead then wording: gone
 *  at once, while its log takes the answer up. */
const onDesk = new Map<string, Map<string, number>>();
/** Past this one never arrived, and the question is back (leadDeskStore.ts). */
const DESK_MS = 10 * 60_000;
/** What the answer on its way from a lead's card answers, by decision id. */
const goingTo = new Map<string, readonly DeskQuestion[]>();
export const leadAnswers = (d: Decision, questions: readonly DeskQuestion[]) => void goingTo.set(d.id, questions);
/** It didn't go after all: its questions are open again. */
export function leadUnanswered(d: Decision) {
  for (const q of goingTo.get(d.id) ?? []) onDesk.get(d.key)?.delete(wordingOf(q));
  publish(snap.ready);
}

/** What a lead's desk has open, as last read, but for what's answered from here. */
function deskNow(key: string, w: Waiting | null, now: number): Waiting | null {
  const sent = onDesk.get(key);
  if (!w?.lead || w.prompt || !sent?.size) return w;
  return leadWaiting(w.agent, w.lead.questions.filter((q) => now - (sent.get(wordingOf(q)) ?? -Infinity) > DESK_MS));
}

function publish(ready: boolean) {
  const s = getApp();
  const machines = reachedOf(s);
  const { hide, leads } = leadsOf(s);
  const now = Date.now();
  const fresh = new Map<string, Waiting | null>();
  for (const row of toRead(machines, now, hide, leads)) {
    const f = found.get(row.key);
    if (leads.has(row.key)) {
      // Its desk stands while it works; not a prompt that's gone, or behind one.
      const prompt = row.agent.status === "needs_feedback";
      if (f && prompt === !!f.got?.prompt && (!f.got || f.got.lead)) fresh.set(row.key, deskNow(row.key, f.got && { ...f.got, agent: row.agent }, now));
    } else if (f && f.at === row.agent.status_changed_at && f.status === row.agent.status) fresh.set(row.key, f.got);
  }
  const list = decisionsAcross(machines, fresh, away.current, now, hide, leads).filter((d) => !gone.has(d.id));
  followPicks(list);
  const reached = machines.map((m) => m.hostId).join(",");
  // Only a change anyone would see makes a new list.
  const sig = [ready, reached, ...list.map((d) => `${d.id}|${d.agent.name}|${d.agent.alive}|${d.w.card ? d.w.n : d.w.said.length}${d.w.lead ? `|${d.agent.status}` : ""}`)].join("\n");
  if (sig === lastSig) return;
  lastSig = sig;
  snap = { list, ready, reached };
  listeners.forEach((l) => l());
}

/** A lead's card has another number once a question is answered or asked:
 *  what you'd picked on the others goes along. */
function followPicks(list: readonly Decision[]) {
  for (const d of list) {
    const t = d.w.lead && tapsOf(d.key);
    const was = t && t.n !== d.w.n && snap.list.find((x) => x.key === d.key && x.w.n === t.n);
    if (was && !laterOf(was.id)) setTaps(d.key, d.w.n, movePicks(was.w.card, d.w.card, t.picks));
  }
}

const reads = new ThreadReads((hostId, agent, from, win) => conn(hostId).readTranscript(agent, from, win));

/** S96: Tasks' rows say each finished thread's last reply from what's read
 *  here, rather than reading it again; told as reads land. */
const readSubs = new Set<() => void>();

/** A thread's last reply as last read here (by threadKey), or null. */
export function lastReplyOf(key: string): string | null {
  const e = reads.latest(key) ?? [];
  for (let i = e.length - 1; i >= 0; i--) if (e[i].kind === "claude") return e[i].text;
  return null;
}

/** What a thread's latest reply asks, unless you put it away; and hear each read. */
export function askedOf(hostId: string, a: { id: string; status: string; status_changed_at: number }): boolean {
  const key = threadKey(hostId, a.id);
  const f = found.get(key);
  return !!f?.got && f.at === a.status_changed_at && f.status === a.status && !!withoutPutAway(f.got, away.current, key);
}
export function onReplies(f: () => void): () => void {
  const offs = [onRead(f), away.subscribe(f)];
  return () => offs.forEach((off) => off());
}

/** Whether Decisions lists a thread now (by threadKey): it asks you something. */
export const waitsOnYou = (key: string): boolean => snap.list.some((d) => d.key === key);

/** The same for a row to show, drawn again only when that thread's changes:
 *  coming to a tab reads a dozen threads, one after another. */
export function useLastReply(key: string): string | null {
  return useGated(onRead, () => lastReplyOf(key));
}
const onRead = (f: () => void) => (readSubs.add(f), () => void readSubs.delete(f));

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
function readMachine(hostId: string, rows: HostThread[], leads: ReadonlySet<string>): Promise<boolean> {
  return inLanes(rows, lanesOf(hostId), () => held(hostId), async (r) => {
    const f = found.get(r.key);
    const changed = !f || f.at !== r.agent.status_changed_at || f.status !== r.agent.status;
    const got = await reads.waiting(hostId, r.key, r.agent, changed, leads.has(r.key)).catch(() => undefined);
    // Unreadable: a prompt still shows; a reply waits for the next read.
    if (got !== undefined) {
      found.set(r.key, { at: r.agent.status_changed_at, status: r.agent.status, got });
      reread.delete(r.key);
      keepSoon();
      readSubs.forEach((f) => f());
    }
    publish(firstDone);
  });
}

/** Since the app last came back: the machines whose threads a scan begun
 *  after that, with the machine online, has been through. */
const settled = new Set<string>();
const settledSubs = new Set<() => void>();
/** Since then too: the machines that were tried and didn't answer. */
const missed = new Set<string>();
const wasTrying = new Set<string>();
function noteMissed(live: AppState["live"]) {
  for (const [id, l] of Object.entries(live)) {
    // Not the sockets closed as the app goes away.
    if (active && l.socket === "down" && wasTrying.has(id)) missed.add(id);
    if (l.socket === "up") missed.delete(id);
    if (l.socket === "connecting") wasTrying.add(id);
    else wasTrying.delete(id);
  }
}
let backGen = 0;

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
    const gen = backGen;
    const machines = reachedOf(s);
    const on = machines.filter((m) => online(s, m.hostId)).map((m) => m.hostId);
    const { hide, leads } = leadsOf(s);
    const rows = toRead(machines, Date.now(), hide, leads);
    reads.keepOnly(new Set(rows.map((r) => r.key)));
    const stale = rows.filter((r) => {
      const f = found.get(r.key);
      return !f || f.at !== r.agent.status_changed_at || f.status !== r.agent.status || reread.has(r.key);
    });
    publish(firstDone);
    const by = new Map<string, HostThread[]>();
    for (const r of stale) by.set(r.hostId, [...(by.get(r.hostId) ?? []), r]);
    // The machines side by side, each at its own pace.
    const done = await Promise.all([...by].map(([hostId, list]) => readMachine(hostId, list, leads)));
    later = done.includes(false);
    if (machines.length) firstDone = true;
    publish(firstDone);
    const hosts = [...by.keys()];
    if (gen === backGen) for (const h of on) if (!hosts.includes(h) || done[hosts.indexOf(h)]) settled.add(h);
    settledSubs.forEach((f) => f());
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

/** Answers held with Undo, kept on the phone as they change: for their
 *  cards if the app is closed (or killed from the app switcher, which it
 *  sees only as "inactive") before they go. */
export const HELD_KEY = "observatory.decisions.held";

/** The phone's copy of what's held: one read or write at a time, in order. */
let disk: Promise<unknown> = Promise.resolve();
function onDisk<T>(f: () => Promise<T>): Promise<T> {
  const p = disk.then(f, f);
  disk = p.catch(() => {});
  return p;
}
/** What's on the phone, as far as this run knows ("" for nothing). */
let saved: string | null = null;
/** The last run's copy has been read (loadUnsent): until then this run's
 *  doesn't overwrite it. */
let lastRunRead = false;
/** Write what's held now, or take it away when nothing is. */
function saveHeld(): Promise<void> {
  if (!lastRunRead) return Promise.resolve();
  return onDisk(async () => {
    const k = keeps();
    const v = k.length ? JSON.stringify(k) : "";
    if (v === saved) return;
    saved = v;
    await (v ? AsyncStorage.setItem(HELD_KEY, v) : AsyncStorage.removeItem(HELD_KEY)).catch(() => {});
  });
}
onHeld(() => void saveHeld());

/** These never went: their picks go back on their cards (unless picked
 *  over since), which say they weren't sent. */
function leaveUnsent(ks: readonly Keep[]) {
  for (const k of ks) if (!tapsOf(k.key)) setTaps(k.key, k.n, k.picks);
  markUnsent(ks.map((k) => k.id));
}

/** The phone's put away: what's held goes now, to each machine that's there,
 *  rather than wait for you to be back (decided 2026-12-27). Undo ends with it. */
function sendHeld() {
  for (const k of keeps()) {
    if (!online(getApp(), hostOfKey(k.key))) continue;
    wentAway(k, laterOf(k.id)?.label ?? "");
    sendNow(k.id);
  }
}
// The sockets stay for it as they do for a reply that was on its way.
beforeAway(() => (sendHeld(), repliesIn()));

// One whose machine is out of reach waits; back, it counts down again.
/** How long coming back waits for a held answer's machine; one not back
 *  by then goes back on its card as Not sent. */
export const BACK_WAIT_MS = 15_000;
let backTimer: ReturnType<typeof setInterval> | null = null;
const stopBack = () => {
  if (backTimer) clearInterval(backTimer);
  backTimer = null;
};
const hostOfKey = (key: string) => key.slice(0, key.indexOf("/"));
/** A thread's turn as its machine says it now (`hostId/agentId`). */
function turnOf(key: string): string | null {
  const a = getApp().live[hostOfKey(key)]?.world.agents[key.slice(key.indexOf("/") + 1)];
  return a ? `${a.status}|${a.status_changed_at}` : null;
}
/** Each paused answer's thread's turn as it went away. */
const turnAway = new Map<string, string | null>();
/** Back from the background the sockets reconnect first, and a card shows
 *  only once its machine is in. Each held answer waits for its machine to
 *  be back and read; then it counts down again (said again to VoiceOver)
 *  if its card is still listed, or its thread's turn hasn't moved (the
 *  reader's card of a thread Decisions doesn't list, such as a lead's);
 *  otherwise (answered elsewhere meanwhile, or a new reply) it goes back on
 *  its card as Not sent, as it does when its machine isn't back within
 *  BACK_WAIT_MS. */
function settleHeld() {
  stopBack();
  const t0 = Date.now();
  const tick = () => {
    const late = Date.now() - t0 >= BACK_WAIT_MS;
    const listed = new Set(snap.list.map((d) => d.id));
    const least = screenReaderOn() ? UNDO_READER_MS : BACK_MS;
    for (const p of pausedOnes()) {
      if (!p.keep) {
        if (late) resume(p.id, Date.now(), least);
        continue;
      }
      const host = hostOfKey(p.keep.key);
      const back = settled.has(host) && online(getApp(), host);
      const was = turnAway.get(p.id);
      if (back && (listed.has(p.id) || (was != null && was === turnOf(p.keep.key)))) {
        const ms = resume(p.id, Date.now(), least);
        const l = laterOf(p.id);
        if (ms !== null && l) announce(heldWords(l.label, ms));
      } else if (back || late) {
        dropLater(p.id);
        leaveUnsent([p.keep]);
      }
    }
    if (!pausedOnes().length) {
      stopBack();
      turnAway.clear();
    }
  };
  backTimer = setInterval(tick, 250);
  tick();
}
RNAppState.addEventListener("change", (st) => {
  if (st === "background") {
    stopBack();
    sendHeld();
    pauseAll();
    for (const p of pausedOnes()) if (p.keep && !turnAway.has(p.id)) turnAway.set(p.id, turnOf(p.keep.key));
    settled.clear();
    missed.clear();
    backGen++;
  } else if (st === "active" && pausedOnes().length) {
    settled.clear();
    missed.clear();
    backGen++;
    settleHeld();
  }
});

/** At launch: answers that were held when the app was closed never went.
 *  Their picks go back on their cards, which say they weren't sent. */
export async function loadUnsent(): Promise<void> {
  const raw = await onDisk(() => AsyncStorage.getItem(HELD_KEY).catch(() => null));
  lastRunRead = true;
  let ks: Keep[] = [];
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(v)) ks = v.filter((k): k is Keep => !!k && typeof k.id === "string" && typeof k.key === "string" && typeof k.n === "number" && !!k.picks && typeof k.picks === "object");
  } catch {}
  // One held now is this run's own, written as it was held.
  leaveUnsent(ks.filter((k) => !laterOf(k.id)));
  saved = null;
  await saveHeld();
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

const onCut = (f: () => void) => (cutSubs.add(f), () => void cutSubs.delete(f));
/** The cut the tab, its badge and Home share. */
export function useCut(): { cut: number; stay: ReadonlySet<string> } {
  return useGated(onCut, () => cutSnap);
}

let started = false;
let lastLive: unknown = null;
let lastGiven: unknown = null;
function start() {
  if (started) return;
  started = true;
  void away.load();
  keepAwayIn(away);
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
    const { live, given } = getApp();
    if (given !== lastGiven) {
      lastGiven = given;
      publish(snap.ready);
    }
    if (live === lastLive) return;
    lastLive = live;
    noteMissed(live);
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
  return useGated(listen, () => snap);
}

/** What the thread by `key` asks you, where the list has it. */
export function asksOf(key: string): "prompt" | "card" | null {
  const d = snap.list.find((x) => x.key === key);
  return d ? (d.w.prompt ? "prompt" : "card") : null;
}
export const useAsks = (key: string) => useGated(listen, () => asksOf(key));
export { listen as onDecisions };

/** Waiting now, outside a component, for the app's icon (push/icon.ts); null
 *  while a paired machine is still being reached or read, when a number
 *  would be too low. */
export function waitingNow(): Decision[] | null {
  const s = getApp();
  // A machine that can't be reached isn't waited for: the tab leaves it out.
  const known = (id: string) => settled.has(id) || missed.has(id) || s.live[id]?.socket === "revoked";
  if (!s.booted || !s.hosts.every((h) => known(h.id))) return null;
  return triage(snap.list, cutAt, (d) => stay.has(d.id)).fresh;
}

/** Hear each change that could move it. */
export function onWaitingNow(f: () => void): () => void {
  const offs = [listen(f), subscribe(f)];
  cutSubs.add(f);
  settledSubs.add(f);
  return () => {
    offs.forEach((off) => off());
    cutSubs.delete(f);
    settledSubs.delete(f);
  };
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
  const qs = goingTo.get(d.id);
  if (qs) onDesk.set(d.key, new Map([...(onDesk.get(d.key) ?? []), ...qs.map((q) => [wordingOf(q), Date.now()] as const)]));
  else gone.add(d.id);
  publish(snap.ready);
}

/** Put away, as the desktop's Put away: it stays away (kept on the phone)
 *  until its thread asks something new. */
export function putAway(d: Decision): string[] {
  // An answer held with Undo doesn't go once its card is put away.
  undoLater(d.id);
  const keys = putAwayKeys(d.key, d.w);
  void away.add(keys);
  tellAway(keys);
  track("action", "decision.put_away", { kind: d.w.prompt ? "prompt" : "card" }, d.hostId);
  return keys;
}

/** Put these away at once ("older than a day"); the keys, for Undo. */
export function putAwayAll(ds: readonly Decision[]): string[] {
  for (const d of ds) undoLater(d.id);
  const keys = ds.flatMap((d) => putAwayKeys(d.key, d.w));
  void away.add(keys);
  tellAway(keys);
  return keys;
}

/** Undo a put-away: they're listed again. */
export function bringBack(keys: readonly string[]) {
  void away.remove(keys).then(() => tellAway(keys));
}
