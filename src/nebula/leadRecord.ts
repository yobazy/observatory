// What was carried out for each lead, kept once per lead on the lead's own
// machine (lead_record.rs) and shared by every copy of the app: the installed
// one, Observatory Dev, Observatory Live and a page of `observatory serve`.
// Kept in each copy's own storage, one opened after another did the work
// would do it all again.
//
// Three rules make a line run at most once:
// - Only the copy that holds a lead acts for it. It says so every few
//   seconds; once it hasn't for LEASE_MS, another may take over.
// - A turn is claimed, on disk, before anything in it is carried out. A copy
//   that dies in between leaves its claim behind: whoever holds the lead
//   next tells it so, and runs none of it.
// - Every change is made to the record as it is now, or not at all.
// Kept free of the app so its tests run under plain Node.
import type { Acted, ToAct } from "./leadTurns.ts";
import { LINE_PREFIX } from "./lead.ts";
import type { Outcome } from "./leadActions.ts";
import { DROPPED, hold } from "./leadWake.ts";

export interface LeadRecord {
  /** The copy of the app acting for the lead, and when it last said so (ms,
   *  by the clock of the lead's machine). */
  holder: { copy: string; at: number } | null;
  /** How far its replies are settled. */
  acted: Acted | null;
  /** When this record began (Unix seconds), until a turn is claimed: nobody
   *  can say whether what the lead wrote before it was carried out. */
  since: number;
  /** A turn being carried out: by which copy, and its actions by name. */
  doing: Doing | null;
  /** Lines held for the lead's next wake (S150), and the latest batches of
   *  them added: one whose write's answer was lost isn't added again. */
  held: string[];
  batches: string[];
  /** When what's held wakes the lead by itself (ms, by its machine's clock):
   *  good news is among it, waiting for the rest of its burst (leadSettle.ts).
   *  Kept here, so whichever copy holds the lead then wakes it. */
  wake?: number;
  /** The good news that wait is for, so it ends once none of it, and
   *  nothing since about the same thread or PR, is held any more. */
  waking?: string[];
  /** Held lines on their way to the lead: taken off `held` first, so no
   *  other copy sends them, and off here once they've gone. */
  sending: Sending[];
  /** The latest events told, so a copy that takes over doesn't tell them again. */
  told: { key: string; copy: string; at: number }[];
  /** What it asked you, reply by reply, so every copy shows it. */
  asks: Asked[];
  /** Asks answered, by askKey(): each once, in whichever copy. */
  answered: string[];
  /** Asks whose answer is being acted on. */
  answering: { key: string; copy: string; at: number }[];
  /** The top lead's: the leads it last heard are running, as its line. A
   *  project's lead: where its bigger tasks last stood (leadTasks.ts). */
  roster?: string;
}

export interface Sending {
  id: string;
  copy: string;
  at: number;
  lines: string[];
  /** The wake these lines were waiting for, if they don't go after all. */
  wake?: number;
  waking?: string[];
}

/** A reply's ASK lines, with what else came of it (leadActions.ts Outcome). */
export type Asked = Pick<Outcome, "n" | "at" | "lines" | "asks">;

export interface Doing {
  copy: string;
  id: string;
  names: string[];
}

/** A holder that hasn't said it's there for this long is gone. */
export const LEASE_MS = 45_000;
/** How often the holder says so, and the others look. */
export const BEAT_MS = 10_000;
const KEEP_TOLD = 200;
const KEEP_ASKS = 40;
/** What another copy left unfinished for this long, it never will. */
export const LEFT_MS = 5 * 60_000;
/** How far apart two copies notice the same news. */
const SAME_NEWS_MS = 10 * 60_000;

/** The turn a claim is for. */
export const turnId = (t: { n: number; at?: number }) => `${t.n}@${t.at ?? 0}`;

/** A lead with no record yet. One `started` here just now has said nothing
 *  before. Any other may have been acted on by an app from before records
 *  were shared: `mark` is what this copy knows of that. */
export function newRecord(now: number, started: boolean, mark?: Acted): LeadRecord {
  return { holder: null, acted: started ? { n: -1 } : (mark ?? null), since: started ? 0 : Math.floor(now / 1000), doing: null, held: [], batches: [], sending: [], told: [], asks: [], answered: [], answering: [] };
}

const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const list = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter((o) => obj(o)) : []);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** A record as read from disk; null when it can't be made out, which counts
 *  as there being none: what was said until now is then in doubt. */
export function parseRecord(raw: unknown): LeadRecord | null {
  const r = obj(raw);
  if (!r || typeof r.since !== "number") return null;
  const holder = obj(r.holder);
  const acted = obj(r.acted);
  const doing = obj(r.doing);
  if ((acted && typeof acted.n !== "number") || (doing && (typeof doing.copy !== "string" || typeof doing.id !== "string"))) return null;
  return {
    holder: holder && typeof holder.copy === "string" && typeof holder.at === "number" ? { copy: holder.copy, at: holder.at } : null,
    acted: acted && actedFrom(acted as unknown as Acted),
    since: r.since,
    doing: doing && { copy: doing.copy as string, id: doing.id as string, names: strings(doing.names) },
    held: strings(r.held),
    batches: strings(r.batches),
    ...(typeof r.wake === "number" ? { wake: r.wake, waking: Array.isArray(r.waking) ? strings(r.waking) : strings(r.held) } : {}),
    sending: list(r.sending).filter((s) => typeof s.id === "string" && Array.isArray(s.lines)) as unknown as Sending[],
    told: list(r.told).filter((t) => typeof t.key === "string" && typeof t.at === "number") as LeadRecord["told"],
    asks: list(r.asks).filter((o) => typeof o.n === "number" && Array.isArray(o.asks) && Array.isArray(o.lines)) as unknown as Asked[],
    answered: strings(r.answered),
    answering: list(r.answering).filter((a) => typeof a.key === "string") as LeadRecord["answering"],
    ...(typeof r.roster === "string" ? { roster: r.roster } : {}),
  };
}

/** Settled replies that can't be made out count as not kept. */
function actedFrom({ settled, from, last, at, ...rest }: Acted): Acted {
  const a = typeof at === "number" ? { ...rest, at } : rest;
  const whole = Array.isArray(settled) && settled.every((m) => typeof m === "string") && typeof from === "number";
  return whole ? { ...a, settled, from, ...(typeof last === "string" ? { last } : {}) } : a;
}

/** The record with `me` holding the lead, or null while another copy does. */
export function take(r: LeadRecord, me: string, now: number): LeadRecord | null {
  // Either way round: a clock set back mustn't keep a dead copy's hold for hours.
  if (r.holder && r.holder.copy !== me && Math.abs(now - r.holder.at) < LEASE_MS) return null;
  return { ...r, holder: { copy: me, at: now } };
}

/** The record with a turn claimed, from before anything in it runs. Null
 *  while another copy holds the lead, or a claim before it isn't settled. */
export function claim(r: LeadRecord, me: string, now: number, turn: Pick<ToAct, "n" | "at" | "upTo">, names: string[]): LeadRecord | null {
  const mine = r.doing ? null : take(r, me, now);
  return mine && { ...mine, acted: turn.upTo, since: 0, doing: names.length ? { copy: me, id: turnId(turn), names } : null };
}

/** The record with `me` holding on while it carries out turn `id`; null once
 *  that turn isn't its to carry out any more. */
export const keepOn = (r: LeadRecord, me: string, now: number, id: string): LeadRecord | null =>
  r.doing?.copy === me && r.doing.id === id ? take(r, me, now) : null;

/** The record with that claim settled. */
export const settle = (r: LeadRecord, d: Doing): LeadRecord | null => (r.doing?.copy === d.copy && r.doing.id === d.id ? { ...r, doing: null } : null);

/** The record as a copy leaves it to a serve that acts instead: let go of,
 *  once nothing this copy claimed is under way. */
export function yieldTo(r: LeadRecord, me: string, now: number): LeadRecord {
  if (r.doing?.copy === me) return take(r, me, now) ?? r;
  return r.holder?.copy === me ? { ...r, holder: null } : r;
}

/** The events in `news` that no other copy has told, noted as told by `me`
 *  before they go. `holding` unset: by a copy that sees what the one holding
 *  the lead can't. This copy's own may repeat, and so may another's from
 *  well before (`ago`, ms since it was noticed): the same news again. */
export function tellOnce(r: LeadRecord, me: string, now: number, news: readonly { key: string; ago: number }[], holding = true): { record: LeadRecord; fresh: Set<string> } | null {
  const mine = holding ? take(r, me, now) : r;
  if (!mine) return null;
  const known = (e: { key: string; ago: number }) => r.told.some((t) => t.copy !== me && t.key === e.key && t.at >= now - e.ago - SAME_NEWS_MS);
  const fresh = new Set(news.filter((e) => !known(e)).map((e) => e.key));
  const told = [...r.told.filter((t) => !fresh.has(t.key)), ...[...fresh].map((key) => ({ key, copy: me, at: now }))].slice(-KEEP_TOLD);
  return { record: { ...mine, told }, fresh };
}

export const addAsks = (r: LeadRecord, { n, at, lines, asks }: Asked): LeadRecord => ({ ...r, asks: [...r.asks, { n, at, lines, asks }].slice(-KEEP_ASKS) });
/** An ask being answered by `me`, from before anything is done about it; null
 *  when it was answered already, or is being in another copy. */
export const answerOnce = (r: LeadRecord, me: string, now: number, key: string): LeadRecord | null =>
  r.answered.includes(key) || r.answering.some((a) => a.key === key && a.copy !== me)
    ? null
    : { ...r, answering: [...r.answering.filter((a) => a.key !== key), { key, copy: me, at: now }] };
export const answerDone = (r: LeadRecord, key: string): LeadRecord => ({
  ...r,
  answering: r.answering.filter((a) => a.key !== key),
  answered: [...r.answered.filter((k) => k !== key), key].slice(-5 * KEEP_ASKS),
});

/** The record with the leads running now (`line`) held for the top lead's next
 *  wake, by the copy that holds it. Its first is only noted: its starting
 *  prompt listed them, unless its `first` is to be told too. Null when it has
 *  heard them already. */
export function noteRoster(r: LeadRecord, me: string, now: number, line: string, first = false): LeadRecord | null {
  if (r.roster === line) return null;
  const mine = take(r, me, now);
  return mine && { ...mine, roster: line, held: r.roster === undefined && !first ? r.held : hold(r.held.filter((l) => l !== r.roster), [line]) };
}

/** What the app did with the lead's own action lines: never news to it. */
const OWN = /^\[observatory\] (?:started|queued|nudged|archived|merged|removed the worktrees?|sent your answer to|held your (?:nudge|answer) to|reported the bug to|passed to|refused) /;

/** The threads and PRs a line names. */
const named = (line: string) => line.match(/\(agent [\w-]+\)|#\d+\b/g) ?? [];

/** `r` with what's held waking the lead at `wake` for the good news
 *  `waking`, or not by itself: so too once none of that news is held any
 *  more and nothing that came since is about its thread or PR (the lead
 *  archived the thread whose "safe to close" was waiting: its own doing, and
 *  routine lines about other threads, are no reason to wake it). */
function wakingAt({ wake: _, waking: __, ...r }: LeadRecord, wake: number | undefined, waking: readonly string[] = []): LeadRecord {
  if (wake === undefined) return r;
  const news = r.held.filter((l) => !OWN.test(l)).flatMap(named);
  // More came than is kept, and the oldest went: the news may be among
  // them, so the lead still hears, of that at least.
  const still = r.held.includes(DROPPED) ? waking : waking.filter((w) => r.held.includes(w) || named(w).some((n) => news.includes(n)));
  return still.length ? { ...r, wake, waking: still.slice(-KEEP_TOLD) } : r;
}

/** A batch of lines held, once however often it's tried. One that wakes the
 *  lead (`wake`: when, for which of its lines: all, unless `news` says)
 *  joins a wait already under way: the first counts. */
export function addHeld(r: LeadRecord, id: string, lines: readonly string[], wake?: number, news: readonly string[] = lines): LeadRecord {
  if (r.batches.includes(id)) return r;
  // A wait with nothing left to wake for is over.
  const waiting = r.held.length ? r.wake : undefined;
  const waking = [...(waiting === undefined ? [] : (r.waking ?? [])), ...(wake === undefined ? [] : news)];
  return wakingAt({ ...r, held: hold(r.held, lines), batches: [...r.batches, id].slice(-KEEP_TOLD) }, waiting ?? wake, waking);
}
/** What's held, on its way with a message, and so with no wake of its own
 *  left to wait for; null when nothing is. */
export const takeHeld = (r: LeadRecord, me: string, now: number, id: string): LeadRecord | null =>
  r.held.length ? wakingAt({ ...r, held: [], sending: [...r.sending, { id, copy: me, at: now, lines: r.held, ...(r.wake === undefined ? {} : { wake: r.wake, waking: r.waking ?? [] }) }] }, undefined) : null;
/** That message went, or it didn't: then its lines go before any held since,
 *  and a wake they were waiting for is tried again, no sooner than `again`. */
export function sentHeld(r: LeadRecord, id: string, went: boolean, again = 0): LeadRecord | null {
  const s = r.sending.find((x) => x.id === id);
  if (!s) return null;
  const rest = { ...r, sending: r.sending.filter((x) => x !== s) };
  if (went) return rest;
  const since = r.held.length ? r.wake : undefined;
  const wakes = [since, typeof s.wake === "number" ? Math.max(s.wake, again) : undefined].filter((w): w is number => w !== undefined);
  const waking = [...(typeof s.wake === "number" ? (s.waking ?? s.lines) : []), ...(since === undefined ? [] : (r.waking ?? []))];
  return wakingAt({ ...rest, held: hold(s.lines, r.held) }, wakes.length ? Math.min(...wakes) : undefined, waking);
}

/** Whether what's held for a lead is due to wake it, at `now` by its machine's clock. */
export const wakeDue = (r: Pick<LeadRecord, "held" | "wake"> | undefined, now: number): boolean => !!r && r.wake !== undefined && r.held.length > 0 && r.wake <= now;

/** What this copy knows of what the record has as unfinished by it. */
export type Mine = (id: string) => "under way" | "done" | "not done";

/** The record with what was left unfinished settled: this copy's by what it
 *  knows, one that's gone by telling the lead it can't be told. */
export function tidy(r: LeadRecord, me: string, now: number, mine: Mine): LeadRecord {
  let out = r;
  const left = (x: { copy: string; at: number }) => x.copy !== me && Math.abs(now - x.at) > LEFT_MS;
  for (const s of r.sending) {
    const how = mine(s.id);
    if (s.copy === me && how !== "under way") out = sentHeld(out, s.id, how === "done")!;
    else if (left(s)) {
      const doubt = `${LINE_PREFIX}Observatory quit while sending you ${s.lines.length} routine ${s.lines.length === 1 ? "update" : "updates"}, and can't tell whether you got them: look at your threads and PRs as they are now`;
      // A wake that may never have reached it: it hears of the doubt now.
      const was = out.held.length ? out.wake : undefined;
      out = wakingAt({ ...sentHeld(out, s.id, true)!, held: hold(out.held, [doubt]) }, typeof s.wake === "number" ? now : was, [...(was === undefined ? [] : (out.waking ?? [])), ...(typeof s.wake === "number" ? [doubt] : [])]);
    }
  }
  for (const a of r.answering) {
    if (a.copy === me) {
      const how = mine(a.key);
      if (how === "done") out = answerDone(out, a.key);
      // Noted, but its answer was lost, so nothing was done: any copy may.
      else if (how === "not done") out = { ...out, answering: out.answering.filter((x) => x !== a) };
    } else if (left(a)) {
      const doubt = `${LINE_PREFIX}Observatory quit while acting on the user's answer to your ${a.key.split("|").slice(2).join("|")}, and can't tell whether it went through: check, and ask again if it still holds`;
      out = { ...answerDone(out, a.key), held: hold(out.held, [doubt]) };
    }
  }
  return out;
}

/** The file on the lead's machine: read with its revision, and written only
 *  if that's still its revision. `now` is that machine's clock. */
export interface RecordIo {
  read: (lead: string) => Promise<{ rev: number; now: number; record: unknown }>;
  write: (lead: string, rev: number, record: LeadRecord) => Promise<boolean>;
}

/** Change a lead's record: `f` gets it as it is now, and again if another
 *  copy changed it meanwhile; null leaves it. Resolves with what it is then,
 *  and whether it changed. Throws when that can't be told, a write whose
 *  answer was lost included. */
export async function change(
  io: RecordIo,
  lead: string,
  fresh: (now: number) => LeadRecord,
  f: (r: LeadRecord, now: number) => LeadRecord | null,
): Promise<{ record: LeadRecord; changed: boolean }> {
  for (let tries = 0; tries < 10; tries++) {
    const { rev, now, record } = await io.read(lead);
    const was = parseRecord(record) ?? fresh(now);
    const next = f(was, now);
    if (!next) return { record: was, changed: false };
    if (await io.write(lead, rev, next)) return { record: next, changed: true };
  }
  throw new Error("the lead's record keeps changing");
}
