// What each lead has said, as read once its turn ended, for its action lines
// (S28). Apart from the reply its chat and badge show (leadCalls.ts), which
// any open view updates: a line is acted on only from a read made of the
// thread as it is now, so words that reached it since are seen first.
import type { TurnReply } from "./leadChat.ts";

export interface LeadTurn {
  /** Everything it has said, oldest first (leadChat.ts turnReplies()). */
  said: TurnReply[];
  /** The thread's status_changed_at and status this was read for. Both: a
   *  status the app reads off a terminal (Codex's, programStatusWatch.ts)
   *  changes without the time. */
  of: number;
  status: string;
  /** The session whose log it is: another one numbers its replies afresh. */
  session?: string | null;
}

const turns = new Map<string, LeadTurn>();
export const noteTurn = (leadId: string, t: LeadTurn) => void turns.set(leadId, t);
/** The thread has moved on: what was read of it before isn't to act on. */
export const dropTurn = (leadId: string) => void turns.delete(leadId);
export const turnOf = (leadId: string): LeadTurn | undefined => turns.get(leadId);

/** How far a lead's replies are settled: each acted on, or refused and the
 *  lead told. */
export interface Acted {
  /** The last entry of the log it was settled from, and the latest time of
   *  any reply settled (Unix seconds). */
  n: number;
  at?: number;
  session?: string | null;
  /** Each reply settled, by when it was said and what it said (markOf()),
   *  in order of time: numbers and clocks can go back, and these stay. Unset
   *  in a record from before they were kept. */
  settled?: string[];
  /** Entry `n`'s own: while it's still at `n` in that session's log, the log
   *  hasn't been renumbered, and what comes after it is new for certain. */
  last?: string;
  /** Up to this time, replies may have been settled that `settled` hasn't. */
  from?: number;
}

/** How many replies are kept there: those of the log as it is, which is read
 *  back 600 entries at most, and the latest from before it. */
const KEEP_SETTLED = 1_000;

/** Kept per reply read: a log is looked at on every change in the app. */
const marked = new WeakMap<object, string>();

/** A reply's time and a short hash (FNV-1a) of its words. */
export function markOf(r: Pick<TurnReply, "at" | "text">): string {
  const had = marked.get(r);
  if (had) return had;
  let h = 0x811c9dc5;
  for (let i = 0; i < r.text.length; i++) h = Math.imul(h ^ r.text.charCodeAt(i), 0x01000193);
  const mark = `${r.at || 0}.${(h >>> 0).toString(36)}`;
  marked.set(r, mark);
  return mark;
}
const timeOf = (mark: string) => Number.parseInt(mark, 10) || 0;

function counted<T>(all: readonly T[]): Map<T, number> {
  const out = new Map<T, number>();
  for (const x of all) out.set(x, (out.get(x) ?? 0) + 1);
  return out;
}

/** The record once everything in the turn's log is settled: nothing in that
 *  log is new to it then, whatever its times and numbers are. */
function settledWith(was: Acted | undefined, turn: LeadTurn, since: number): Acted {
  const here = turn.said.map(markOf);
  const left = counted(here);
  const before = (was?.settled ?? []).filter((m) => {
    const n = left.get(m) ?? 0;
    if (n) left.set(m, n - 1);
    return !n;
  });
  // The earliest go first, so a clock that once ran ahead doesn't put what's
  // said after it in doubt.
  const gone = before.splice(0, Math.max(0, before.length + here.length - KEEP_SETTLED));
  const settled = [...before, ...here].sort((a, b) => timeOf(a) - timeOf(b));
  return {
    n: turn.said.at(-1)?.n ?? -1,
    at: Math.max(was?.at ?? 0, timeOf(settled.at(-1) ?? "")),
    ...(turn.session ? { session: turn.session } : {}),
    settled,
    last: here.at(-1),
    from: Math.max(was ? (was.from ?? was.at ?? 0) : since, timeOf(gone.at(-1) ?? "")),
  };
}

/** What to act on in a lead's turn: its last reply's entry and time, the
 *  words to carry out, and the words to refuse, with what overtook them. */
export interface ToAct {
  n: number;
  at: number;
  session?: string | null;
  /** What the record says once this is claimed. */
  upTo: Acted;
  texts: string[];
  overtaken: { text: string; by: keyof typeof OVERTAKEN }[];
}

/** Why an action line isn't carried out, by what came after it was written
 *  and before it ran. */
export const OVERTAKEN = {
  words: "you were sent a message before Observatory got to it; write it again if it still holds",
  stopped: "you were interrupted before Observatory got to it; write it again if it still holds",
  unsure: "Observatory can't tell whether it carried this out before; write it again if it still holds",
  taken: "Observatory lost hold of your action lines partway (another copy of it took over, or it couldn't reach your machine); write it again if it still holds",
  level: "your level changed before Observatory got to it; write it again if it still holds",
};

/** What to act on in a lead's turn that's ended (its thread at rest, and
 *  read since it came to rest): what it has said since the reply acted on
 *  last. That's its last turn, and any before it that only Observatory's own
 *  lines came after (queued ones go in as a turn ends, before it's read
 *  here). What someone's words, an interrupt or a change of its level
 *  (`levelAt`, Unix seconds) came after is overtaken, and so is what nobody
 *  can say wasn't carried out: said before its record began (`since`, Unix
 *  seconds; leadRecord.ts). Null when there's nothing new, so the same turn
 *  seen on two polls acts once. */
export function replyToAct(
  lead: { status: string; archived: boolean; status_changed_at: number } | undefined,
  turn: LeadTurn | undefined,
  was: Acted | undefined,
  levelAt = 0,
  since = 0,
): ToAct | null {
  if (!lead || lead.archived || !turn || turn.of !== lead.status_changed_at || turn.status !== lead.status) return null;
  if (lead.status === "running" || lead.status === "fresh") return null;
  // A mark from before times were kept, past the end of this log, is another
  // session's: what this one's last turn says may be old, or done already.
  const unsure = !!was && !was.at && was.n > (turn.said.at(-1)?.n ?? -1);
  const acted = unsure ? undefined : was;
  const other = !!acted?.session && !!turn.session && acted.session !== turn.session;
  const same = !!acted?.session && acted.session === turn.session;
  // As it was when last settled, but for what was added since. Only told by
  // a reply there's one of: another just like it may have come to be at `n`.
  const lasts = same && acted?.last ? turn.said.filter((r) => (r.at || 0) === timeOf(acted.last!) && markOf(r) === acted.last) : [];
  const grown = lasts.length === 1 && lasts[0].n === acted!.n && acted!.settled?.filter((m) => m === acted!.last).length === 1;
  // Up to here a reply that isn't in `known` may have been settled.
  const from = acted?.from ?? acted?.at ?? 0;
  const known = counted(grown ? [] : (acted?.settled ?? []));
  const seconds = counted([...known].flatMap(([m, n]) => Array<number>(n).fill(timeOf(m))));
  /** Which one it is of those in this log with the same mark, or time. */
  const nth = new Map<TurnReply, { mark: number; second: number }>();
  const marks = new Map<string, number>();
  const times = new Map<number, number>();
  for (const r of acted?.settled && !grown ? turn.said : []) {
    const [m, at] = [markOf(r), r.at || 0];
    marks.set(m, (marks.get(m) ?? 0) + 1);
    times.set(at, (times.get(at) ?? 0) + 1);
    nth.set(r, { mark: marks.get(m)!, second: times.get(at)! });
  }
  const isNew = (r: TurnReply) => {
    // With nothing acted on yet there's no telling how old an earlier turn is.
    if (!acted) return (since > 0 && r.at > since) || !r.since || r.since === "stopped";
    // Started by this app: it has said nothing before.
    if (acted.n < 0) return true;
    if (grown) return r.n > acted.n;
    // Whatever isn't known to be settled is new, if only to be refused.
    if (acted.settled) return nth.get(r)!.mark > (known.get(markOf(r)) ?? 0) || (!r.at && same && r.n > acted.n);
    // A record from before those were kept goes by time when it's known: a
    // session that started over numbers its replies from 0 again, and an
    // older one brought back has higher numbers.
    if (!acted.at || !r.at) return other || r.n > acted.n;
    return r.at > acted.at || (r.n > acted.n && (same || (r.at === acted.at && !other)));
  };
  // New to this record, but maybe carried out all the same.
  const doubt = (r: TurnReply) => {
    if (unsure || (since > 0 && (r.at || 0) <= since)) return true;
    if (!acted || acted.n < 0) return false;
    // The same words in the same second as one settled: never run again.
    if (acted.settled?.includes(markOf(r))) return true;
    if (grown) return false;
    if (!r.at) return other || !!acted.at || r.n <= acted.n;
    if (!acted.at) return other;
    if (r.at <= from) return true;
    // Brought here by another session, it may be from before this record.
    if (!same) return r.at <= acted.at;
    // As many as were settled of that second may be those, read differently.
    return acted.settled ? nth.get(r)!.second <= (seconds.get(r.at) ?? 0) : r.n <= acted.n;
  };
  const fresh = turn.said.filter(isNew);
  const last = fresh.at(-1);
  if (!last) return null;
  const by = (r: TurnReply) => (r.since === "words" || r.since === "stopped" ? r.since : levelAt > 0 && r.at <= levelAt ? "level" : doubt(r) ? "unsure" : null);
  const out: ToAct = { n: last.n, at: last.at, ...(turn.session ? { session: turn.session } : {}), upTo: settledWith(was, turn, since), texts: [], overtaken: [] };
  for (const r of fresh) {
    const late = by(r);
    if (late) out.overtaken.push({ text: r.text, by: late });
    else out.texts.push(r.text);
  }
  return out;
}
