// leadRecord.ts wired to the app: this copy's hold on each lead, the turns it
// claims, and the lines held for a lead's next wake. The record is on the
// lead's own machine, so for a lead on pc every call here goes there.
import { invoke } from "@tauri-apps/api/core";
import { allCards } from "./cards";
import { isPreview } from "./client";
import { LINE_PREFIX } from "./lead";
import { adoptAsks, leadActs } from "./leadActions";
import { rulesOwed, rulesTold, showHeld, topAsksOwed } from "./leadDeskStore";
import { mayAct, type Hand } from "./leadHand";
import { syncActs } from "./leadSharedBook";
import { IS_HAND } from "../web/platform";
import { type Mine, addAsks, addHeld, answerDone, answerOnce, BEAT_MS, change, claim, keepOn, LEASE_MS, newRecord, noteRoster, sentHeld, settle, take, takeHeld, tellOnce, tidy, turnId, yieldTo, type Asked, type Doing, type LeadRecord, type RecordIo } from "./leadRecord";
import type { Acted, ToAct } from "./leadTurns";
import { RETRY_MS, SETTLE_MS } from "./leadSettle";
import { MAX_HELD } from "./leadWake";
import { getState } from "./store";

/** This run of this copy: opened again, it's another. */
const ME = crypto.randomUUID();

/** The browser preview has no disk: a record there lasts as long as the page. */
const made = new Map<string, { rev: number; record: unknown }>();
const io: RecordIo = {
  read: async (lead) => {
    if (isPreview()) return { rev: 0, record: null, ...made.get(lead), now: Date.now() };
    // Until a lead is listed there's no telling which machine it's on.
    if (!getState().agents[lead]) throw new Error("that lead isn't listed");
    return invoke("lead_record_read", { lead });
  },
  write: async (lead, rev, record) => {
    if (isPreview()) return !!made.set(lead, { rev: rev + 1, record });
    if (!getState().agents[lead]) throw new Error("that lead isn't listed");
    return invoke("lead_record_write", { lead, rev, record });
  },
};

/** Leads started here in this run: they've said nothing before. */
const started = new Set<string>();
export const noteStarted = (leadId: string) => void started.add(leadId);

const seen = new Map<string, LeadRecord>();
/** A lead's record as last seen here. */
export const recordOf = (leadId: string): LeadRecord | undefined => seen.get(leadId);

/** Told of each record as it's read (leadTell.ts watches for a wake in it). */
const watchers = new Set<(leadId: string, record: LeadRecord) => void>();
export const onRecord = (f: (leadId: string, record: LeadRecord) => void) => void watchers.add(f);
/** How far each lead's machine's clock is ahead of this one's, as last seen. */
const ahead = new Map<string, number>();
export const machineNow = (leadId: string) => Date.now() + (ahead.get(leadId) ?? 0);

/** Until when (this Mac's clock) no other copy can have taken the lead over. */
const mineUntil = new Map<string, number>();
export const isMine = (leadId: string) => (mineUntil.get(leadId) ?? 0) > Date.now();

async function update(leadId: string, f: (r: LeadRecord, now: number) => LeadRecord | null): Promise<boolean> {
  const asked = Date.now();
  const { acted, actedAt } = leadActs();
  const mark: Acted | undefined = acted[leadId] === undefined ? undefined : { n: acted[leadId], at: actedAt[leadId] };
  let at = 0;
  const { record, changed } = await change(io, leadId, (now) => newRecord(now, started.has(leadId), mark), (r, now) => f(r, (at = now)));
  if (changed) started.delete(leadId);
  seen.set(leadId, record);
  if (at) ahead.set(leadId, at - Date.now());
  // From before it was asked, and a little less than the others wait.
  if (record.holder?.copy !== ME) mineUntil.delete(leadId);
  else if (changed && record.holder.at === at) mineUntil.set(leadId, asked + LEASE_MS - 5_000);
  showHeld(leadId, record.held);
  adoptAsks(leadId, record.asks, record.answered);
  watchers.forEach((f) => f(leadId, record));
  return changed;
}

/** Read a lead's record afresh; false when it can't be read just now. */
export const refreshRecord = (leadId: string): Promise<boolean> => update(leadId, () => null).then(() => true, () => false);

/** Held lines sent from here and asks answered here, for a record that hasn't
 *  heard how they went. */
const mine = new Map<string, ReturnType<Mine>>();

const settled = (r: LeadRecord, now: number) => tidy(r, ME, now, (id) => mine.get(id) ?? "not done");

const nextBeat = new Map<string, number>();
/** Leads whose machine runs an Observatory without records. */
const old = new Set<string>();

/** What each lead's machine last said of its serve, which acts for the lead
 *  before any app does (leadHand.ts). Null: from before serves could. */
const hands = new Map<string, Hand | null>();
export const handOf = (leadId: string): Hand | null | undefined => hands.get(leadId);
const handListeners = new Set<() => void>();
export const watchHands = (l: () => void) => (handListeners.add(l), () => void handListeners.delete(l));

const TOO_OLD = /not available on the web yet/;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ask it. One that can't be asked is as it was: this copy acts only once
 *  that machine's record says nobody else does. */
async function askHand(leadId: string) {
  if (IS_HAND || isPreview()) return;
  const was = JSON.stringify(hands.get(leadId));
  await invoke<Hand | null>("lead_hand_state", { lead: leadId }).then(
    (h) => hands.set(leadId, h),
    (e) => TOO_OLD.test(errText(e)) && hands.set(leadId, null),
  );
  if (JSON.stringify(hands.get(leadId)) !== was) handListeners.forEach((l) => l());
}
/** Whether this copy leaves a lead to its machine's serve. */
export const yields = (leadId: string) => !IS_HAND && mayAct(hands.get(leadId), leadId);

/** Say this copy is here for a lead, or take it over once nobody else is.
 *  `then` runs when it became this copy's; `tooOld` once, when its machine
 *  can't keep a record: nothing is done for that lead until it can;
 *  `othersHave` each time another copy is seen to have it. */
export function keepLead(leadId: string, then: () => void, tooOld: () => void, othersHave: (leadId: string) => void) {
  if ((nextBeat.get(leadId) ?? 0) > Date.now()) return;
  nextBeat.set(leadId, Date.now() + BEAT_MS);
  const was = isMine(leadId);
  const beat = (r: LeadRecord, now: number) => {
    // What this copy left unfinished is settled whoever has the lead.
    const next = settled(yields(leadId) ? yieldTo(r, ME, now) : (take(r, ME, now) ?? r), now);
    return next === r ? null : next;
  };
  for (const m of moves) if (leadOf(m.project) === leadId) void move(m);
  // What the others did comes in first, so nothing goes by less than that.
  const look = async () => {
    await askHand(leadId);
    await syncActs(leadId).catch(() => {});
    return update(leadId, beat);
  };
  void look().then(
    () => {
      old.delete(leadId);
      if (waiting.has(leadId)) void flush(leadId);
      if (!isMine(leadId)) othersHave(leadId);
      if (!was && isMine(leadId)) then();
    },
    (e) => {
      // Out of reach, or being updated: asked again at the next beat.
      if (!TOO_OLD.test(errText(e)) || old.has(leadId)) return;
      old.add(leadId);
      tooOld();
    },
  );
}

/** Stop acting for a lead now, for the next to take it: this machine's
 *  switch was turned off, or the lead is another's. */
export const letGo = (leadId: string): Promise<unknown> => {
  nextBeat.delete(leadId);
  return update(leadId, (r, now) => (r.doing?.copy === ME ? take(r, ME, now) : r.holder?.copy === ME ? { ...r, holder: null } : null)).catch(() => false);
};

/** Claim what `of` finds to carry out in the record as it is now, before any
 *  of it runs. Null when there's nothing, or it isn't this copy's to do. */
export async function claimTurn<T extends ToAct>(leadId: string, of: (r: LeadRecord) => T | null, names: (t: T) => string[]): Promise<T | null> {
  if (yields(leadId)) return null;
  let got: T | null = null;
  const went = await update(leadId, (r, now) => {
    got = of(r);
    return got && claim(r, ME, now, got, names(got));
  });
  return went ? got : null;
}

/** Whether this copy still has the turn it claimed; read afresh each time.
 *  False too when that can't be told. */
export const stillMine = (leadId: string, turn: Acted): Promise<boolean> =>
  update(leadId, (r, now) => keepOn(r, ME, now, turnId(turn))).catch(() => false);

/** Claims carried out here, or whose lead was told they were cut short,
 *  though the record may not have heard. */
const ended = new Set<string>();
const claimKey = (leadId: string, d: Doing) => `${leadId}|${d.copy}|${d.id}`;

export const noteEnded = (leadId: string, d: Doing) => void ended.add(claimKey(leadId, d));

/** A claimed turn is done with. */
export function endTurn(leadId: string, turn: Acted): Promise<boolean> {
  const d = { copy: ME, id: turnId(turn), names: [] };
  noteEnded(leadId, d);
  return clearClaim(leadId, d);
}
export const clearClaim = (leadId: string, d: Doing): Promise<boolean> => update(leadId, (r) => settle(r, d)).catch(() => false);

/** Whether a claim ended here, and only the record is behind. */
export const endedHere = (leadId: string, d: Doing) => ended.has(claimKey(leadId, d));

/** The events in `news` to tell now, by key, each noted before it goes; null
 *  when another copy has the lead. `elsewhere`: of threads on a machine that
 *  one can't see. */
export async function claimEvents(leadId: string, news: readonly { key: string; ago: number }[], elsewhere = false): Promise<Set<string> | null> {
  if (!elsewhere && yields(leadId)) return null;
  let fresh: Set<string> | null = null;
  await update(leadId, (r, now) => {
    const t = tellOnce(r, ME, now, news, !elsewhere);
    fresh = t && t.fresh;
    return t && t.record;
  });
  return fresh;
}
/** Those didn't go after all: another copy may tell them. */
export const unclaimEvents = (leadId: string, keys: ReadonlySet<string>) =>
  update(leadId, (r) => ({ ...r, told: r.told.filter((t) => t.copy !== ME || !keys.has(t.key)) })).catch(() => false);

/** What a reply asked you, for the other copies to show too. One from before
 *  S207 takes a suggestion for an ask to archive, of a thread that's gone
 *  here, which it doesn't show. */
const readByAll = (a: Asked["asks"][number]) => (a.kind === "plan" ? { ...a, what: "archive", agentId: "" } : a);
export const shareAsks = (leadId: string, o: Asked) => update(leadId, (r) => addAsks(r, { ...o, asks: o.asks.map(readByAll) })).catch(() => false);

/** Answer an ask, unless it has been in some copy: `go` does it. When it
 *  can't be noted first, nothing is done and it can be answered again. */
export async function answerShared<T>(leadId: string, key: string, go: () => Promise<T>): Promise<T | null> {
  if (mine.get(key) === "under way" || mine.get(key) === "done") return null;
  mine.set(key, "under way");
  let went = false;
  try {
    went = await update(leadId, (r, now) => answerOnce(r, ME, now, key));
    return went ? await go() : null;
  } finally {
    mine.set(key, went ? "done" : "not done");
    if (went) await update(leadId, (r) => answerDone(r, key)).catch(() => {});
  }
}

// ---- lines held for its next wake (S150) ----

/** Held here, on their way to the record: kept over a restart, for a machine
 *  that's out of reach. A batch that got there after all isn't added twice. */
const WAITING = "observatory.heldWaiting";
/** `wake`: the good news among them, which wakes the lead once it has waited (leadSettle.ts). */
type Batch = { id: string; lines: string[]; wake?: string[] };
const waiting = new Map<string, Batch[]>(loadWaiting());
const flushing = new Map<string, Promise<unknown>>();

function loadWaiting(): [string, Batch[]][] {
  try {
    const raw = JSON.parse(localStorage.getItem(WAITING) ?? "{}");
    return Object.entries(raw && typeof raw === "object" ? raw : {}).flatMap(([id, x]) => (Array.isArray(x) ? [[id, x.filter((h) => typeof h?.id === "string" && Array.isArray(h.lines))]] : []));
  } catch {
    return [];
  }
}
function setWaiting(leadId: string, batches: Batch[]) {
  if (batches.length) waiting.set(leadId, batches.slice(-MAX_HELD));
  else waiting.delete(leadId);
  try {
    localStorage.setItem(WAITING, JSON.stringify(Object.fromEntries(waiting)));
  } catch {
    // Without storage they last until the app quits.
  }
}

/** The lines of a batch that wake the lead: all of it, in one kept from before they were listed. */
const news = (h: Batch) => (Array.isArray(h.wake) ? h.wake : h.lines);

function flush(leadId: string): Promise<unknown> {
  const next = (flushing.get(leadId) ?? Promise.resolve()).then(async () => {
    const all = waiting.get(leadId);
    if (!all?.length) return;
    // A record that can't be reached gets them at a later beat.
    // The wait starts when they reach the record, by its machine's clock.
    const went = await update(leadId, (r, now) => all.reduce((x, h) => addHeld(x, h.id, h.lines, h.wake ? now + SETTLE_MS : undefined, news(h)), r)).catch(() => false);
    if (went) setWaiting(leadId, (waiting.get(leadId) ?? []).filter((h) => !all.includes(h)));
  });
  flushing.set(leadId, next);
  return next;
}

/** Lines a lead needn't be woken for now: they go with the next thing it's
 *  sent. `wake` is the good news among them: once it has waited for the
 *  rest of its burst, what's held then wakes the lead by itself. */
export function holdLines(leadId: string, lines: readonly string[], wake: readonly string[] = []): Promise<unknown> {
  if (!lines.length) return Promise.resolve();
  setWaiting(leadId, [...(waiting.get(leadId) ?? []), { id: crypto.randomUUID(), lines: [...lines], ...(wake.length ? { wake: [...wake] } : {}) }]);
  return flush(leadId);
}

const telling = new Set<string>();
/** The leads running now, held for the top lead's next wake when they aren't
 *  the ones it last heard of. Kept in its record, so neither a restart nor
 *  another copy of the app tells it the same list again. A project's lead
 *  hears of its bigger tasks this way (leadTasks.ts). True once it's there. */
export function holdRoster(topId: string, line: string, first = false): boolean {
  if (seen.get(topId)?.roster === line) return true;
  if (!isMine(topId) || telling.has(topId)) return false;
  telling.add(topId);
  void update(topId, (r, now) => noteRoster(r, ME, now, line, first))
    .catch(() => false)
    .finally(() => telling.delete(topId));
  return false;
}

/** The leads it last heard of, once its record is read. */
export const heardRoster = (topId: string): string | undefined => seen.get(topId)?.roster;

/** `holdLines`, under a name of their own: however often it's tried, and by
 *  whichever copy, they're held once. Throws when they can't be. */
export const holdOnce = (leadId: string, id: string, lines: readonly string[]) =>
  update(leadId, (r) => {
    const next = addHeld(r, id, lines);
    return next === r ? null : next;
  });

/** How long a message waits for the lines held for it. */
const TAKE_MS = 2_000;

/** The held lines of one message went with it, or didn't. A record that
 *  can't be told now is at a later beat. */
function endSend(leadId: string, id: string, went: boolean) {
  mine.set(id, went ? "done" : "not done");
  return update(leadId, (r, now) => sentHeld(r, id, went, now + RETRY_MS)).catch(() => false);
}

/** What's held for a lead, marked in the record as on its way under `id` so
 *  that no other copy sends it too. Nothing when its machine doesn't answer
 *  in time (null); what turns out to be taken then is put back. */
async function takeFor(leadId: string, id: string): Promise<string[] | null> {
  mine.set(id, "under way");
  let late = false;
  let lines: string[] = [];
  const taken = flush(leadId)
    .then(() =>
      update(leadId, (r, now) => {
        lines = r.held;
        return takeHeld(r, ME, now, id);
      }),
    )
    .then(
      () => {
        if (late) void endSend(leadId, id, false);
        return lines;
      },
      () => (mine.set(id, "not done"), null),
    );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<null>((r) => {
    timer = setTimeout(() => ((late = true), r(null)), TAKE_MS);
  });
  return Promise.race([taken, enough]).finally(() => clearTimeout(timer));
}

/** Send a lead something with what goes ahead of it: its rules when it hasn't
 *  had them (the desk's, or how the top lead asks), and the held lines. `go` resolves false when nothing
 *  went; then, and when it fails, the lines stay held. `unread`: what's held
 *  couldn't be looked at. */
export async function withHeldLines<T>(leadId: string, go: (first: string[], unread: boolean) => Promise<T>): Promise<T> {
  const id = crypto.randomUUID();
  const took = await takeFor(leadId, id);
  const held = took ?? [];
  const rules = getState().prefs.topLead?.agentId === leadId ? topAsksOwed(leadId) : rulesOwed(leadId);
  try {
    const how = await go([...rules, ...held], took === null);
    if (held.length) await endSend(leadId, id, how !== false);
    if (how !== false && rules.length) rulesTold(leadId);
    return how;
  } catch (e) {
    if (held.length) await endSend(leadId, id, false);
    throw e;
  }
}

/** What was held for a lead that was restarted, on its way to the project's
 *  lead by then, which may have been restarted again: tried until it's there,
 *  over a restart of the app too. */
interface Move {
  id: string;
  from: string;
  project: string;
  at: number;
}
const leadOf = (project: string) => allCards()[project]?.lead?.agentId;
const MOVES = "observatory.heldMoves";
/** After this long the lead before can't be read any more, and the new one is told. */
const MOVE_MS = 60 * 60_000;
let moves: Move[] = loadMoves();
const moving = new Set<string>();

function loadMoves(): Move[] {
  try {
    const raw = JSON.parse(localStorage.getItem(MOVES) ?? "[]");
    return Array.isArray(raw) ? raw.filter((m) => [m?.id, m?.from, m?.project].every((x) => typeof x === "string") && typeof m.at === "number") : [];
  } catch {
    return [];
  }
}
function setMoves(next: Move[]) {
  moves = next;
  try {
    localStorage.setItem(MOVES, JSON.stringify(moves));
  } catch {
    // Without storage they last until the app quits.
  }
}

/** Marked as on its way in the old record, kept here for the new one under the
 *  move's id, then off the old one: tried again from any point, it adds once. */
async function move(m: Move) {
  const { id, from, project, at } = m;
  if (moving.has(id)) return;
  moving.add(id);
  mine.set(id, "under way");
  try {
    const late = waiting.get(from) ?? [];
    let lines: string[] = [];
    // Good news among them was waiting to wake the lead: it wakes the new one.
    let wake: string[] | null = null;
    // A message to it still on its way, or an answer being acted on: what
    // comes of that is held for it after this, so there's another move to make.
    let more = false;
    await update(from, (r, now) => {
      // Marked by this move before the app quit: still whole, so not in doubt.
      const own = r.sending.find((s) => s.id === id);
      const rest = own ? { ...r, sending: r.sending.filter((s) => s !== own) } : r;
      const all = late.reduce((x, h) => addHeld(x, h.id, h.lines, h.wake ? now : undefined, news(h)), settled(rest, now));
      more = all.sending.length > 0 || all.answering.length > 0 || (!!own && all.held.length > 0);
      const out = own ? { ...all, sending: [...all.sending, own] } : takeHeld(all, ME, now, id);
      const going = out?.sending.find((s) => s.id === id);
      lines = going?.lines ?? [];
      wake = typeof going?.wake === "number" ? (going.waking ?? lines) : null;
      return out ?? (all === r ? null : all);
    });
    const to = leadOf(project);
    // None for now: they wait for the next one.
    if (!to || to === from) return;
    if (late.length) setWaiting(from, (waiting.get(from) ?? []).filter((h) => !late.includes(h)));
    if (lines.length) setWaiting(to, [...(waiting.get(to) ?? []).filter((h) => h.id !== id), { id, lines, ...(wake ? { wake } : {}) }]);
    setMoves([...moves.filter((x) => x.id !== id), ...(more ? [{ ...m, id: crypto.randomUUID() }] : [])]);
    void flush(to);
    if (lines.length) await endSend(from, id, true);
  } catch {
    const to = leadOf(project);
    if (!to || Date.now() - at < MOVE_MS) return;
    setMoves(moves.filter((x) => x.id !== id));
    void holdLines(to, [`${LINE_PREFIX}Observatory couldn't read the updates held for the lead before you, so some may be missing: look at your threads and PRs as they are now`]);
  } finally {
    moving.delete(id);
  }
}

/** A project's restarted lead gets what was held for the one before it. */
export function handOverHeld(from: string | undefined, project: string) {
  if (!from) return;
  const m = { id: crypto.randomUUID(), from, project, at: Date.now() };
  setMoves([...moves, m]);
  void move(m);
}
