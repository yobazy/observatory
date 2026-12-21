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
import type { Acted } from "./leadTurns.ts";
import type { Outcome } from "./leadActions.ts";
import { hold } from "./leadWake.ts";

export interface LeadRecord {
  /** The copy of the app acting for the lead, and when it last said so (ms,
   *  by the clock of the lead's machine). */
  holder: { copy: string; at: number } | null;
  /** The last reply acted on. */
  acted: Acted | null;
  /** When this record began (Unix seconds), until a turn is claimed: nobody
   *  can say whether what the lead wrote before it was carried out. */
  since: number;
  /** A turn being carried out: by which copy, and its actions by name. */
  doing: Doing | null;
  /** Lines held for the lead's next wake (S150). */
  held: string[];
  /** The latest events told, so a copy that takes over doesn't tell them again. */
  told: { key: string; copy: string }[];
  /** What it asked you, reply by reply, so every copy shows it. */
  asks: Asked[];
  /** Asks answered, by askKey(): each once, in whichever copy. */
  answered: string[];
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

/** The turn a claim is for. */
export const turnId = (t: { n: number; at?: number }) => `${t.n}@${t.at ?? 0}`;

/** A lead with no record yet. One `started` here just now has said nothing
 *  before. Any other may have been acted on by an app from before records
 *  were shared: `mark` is what this copy knows of that. */
export function newRecord(now: number, started: boolean, mark?: Acted): LeadRecord {
  return { holder: null, acted: started ? { n: -1 } : (mark ?? null), since: started ? 0 : Math.floor(now / 1000), doing: null, held: [], told: [], asks: [], answered: [] };
}

const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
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
    acted: acted && (acted as unknown as Acted),
    since: r.since,
    doing: doing && { copy: doing.copy as string, id: doing.id as string, names: strings(doing.names) },
    held: strings(r.held),
    told: (Array.isArray(r.told) ? r.told : []).filter((t) => typeof obj(t)?.key === "string" && typeof t.copy === "string"),
    asks: (Array.isArray(r.asks) ? r.asks : []).filter((o) => typeof obj(o)?.n === "number" && Array.isArray(o.asks) && Array.isArray(o.lines)),
    answered: strings(r.answered),
  };
}

/** The record with `me` holding the lead, or null while another copy does. */
export function take(r: LeadRecord, me: string, now: number): LeadRecord | null {
  // Either way round: a clock set back mustn't keep a dead copy's hold for hours.
  if (r.holder && r.holder.copy !== me && Math.abs(now - r.holder.at) < LEASE_MS) return null;
  return { ...r, holder: { copy: me, at: now } };
}

/** The record with a turn claimed, from before anything in it runs. Null
 *  while another copy holds the lead, or a claim before it isn't settled. */
export function claim(r: LeadRecord, me: string, now: number, acted: Acted, names: string[]): LeadRecord | null {
  const mine = r.doing ? null : take(r, me, now);
  return mine && { ...mine, acted, since: 0, doing: names.length ? { copy: me, id: turnId(acted), names } : null };
}

/** The record with `me` holding on while it carries out turn `id`; null once
 *  that turn isn't its to carry out any more. */
export const keepOn = (r: LeadRecord, me: string, now: number, id: string): LeadRecord | null =>
  r.doing?.copy === me && r.doing.id === id ? take(r, me, now) : null;

/** The record with that claim settled. */
export const settle = (r: LeadRecord, d: Doing): LeadRecord | null => (r.doing?.copy === d.copy && r.doing.id === d.id ? { ...r, doing: null } : null);

/** The events among `keys` that no other copy has told, noted as told by
 *  `me` before they go. This copy's own may repeat: the same news again. */
export function tellOnce(r: LeadRecord, me: string, now: number, keys: readonly string[]): { record: LeadRecord; fresh: Set<string> } | null {
  const mine = take(r, me, now);
  if (!mine) return null;
  const others = new Set(r.told.filter((t) => t.copy !== me).map((t) => t.key));
  const fresh = new Set(keys.filter((k) => !others.has(k)));
  const told = [...r.told.filter((t) => !fresh.has(t.key)), ...[...fresh].map((key) => ({ key, copy: me }))].slice(-KEEP_TOLD);
  return { record: { ...mine, told }, fresh };
}

export const addAsks = (r: LeadRecord, { n, at, lines, asks }: Asked): LeadRecord => ({ ...r, asks: [...r.asks, { n, at, lines, asks }].slice(-KEEP_ASKS) });
/** An ask answered, from before anything is done about it; null when it was already. */
export const answerOnce = (r: LeadRecord, key: string): LeadRecord | null => (r.answered.includes(key) ? null : { ...r, answered: [...r.answered, key].slice(-5 * KEEP_ASKS) });

export const addHeld = (r: LeadRecord, lines: readonly string[]): LeadRecord => ({ ...r, held: hold(r.held, lines) });
/** Lines taken to go with a message that didn't go: before any held since. */
export const putBack = (r: LeadRecord, lines: readonly string[]): LeadRecord => ({ ...r, held: hold(lines, r.held) });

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
