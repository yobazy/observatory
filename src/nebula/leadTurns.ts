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
  /** The time of each reply settled, in order, one for each: numbers and
   *  clocks can go back, and what a reply was once logged as saying at a
   *  time stays. Unset in a record from before they were kept. */
  times?: number[];
  /** Up to this time, replies may have been settled that `times` hasn't. */
  from?: number;
}

/** How many times are kept: a log is read back this many entries at most. */
const KEEP_TIMES = 600;

/** The record once everything in `said` is settled. Nothing in that log is
 *  new to it then, whatever its times and numbers are. */
function settledWith(was: Acted | undefined, turn: LeadTurn, since: number): Acted {
  const times: number[] = [];
  const [kept, here] = [was?.times ?? [], turn.said.map((r) => r.at).filter((at) => at > 0)].map(counted);
  for (const at of new Set([...kept.keys(), ...here.keys()])) times.push(...Array<number>(Math.max(kept.get(at) ?? 0, here.get(at) ?? 0)).fill(at));
  times.sort((a, b) => a - b);
  // The earliest go first, so a clock that once ran ahead doesn't put what's
  // said after it in doubt.
  const gone = times.splice(0, Math.max(0, times.length - KEEP_TIMES));
  return {
    n: turn.said.at(-1)?.n ?? -1,
    at: Math.max(was?.at ?? 0, times.at(-1) ?? 0),
    ...(turn.session ? { session: turn.session } : {}),
    times,
    from: Math.max(was ? (was.from ?? was.at ?? 0) : since, gone.at(-1) ?? 0),
  };
}

function counted(times: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const at of times) out.set(at, (out.get(at) ?? 0) + 1);
  return out;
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
  // Up to here a reply that isn't among the times may have been settled.
  const from = acted?.from ?? acted?.at ?? 0;
  const settled = counted(acted?.times ?? []);
  const passed = new Map<number, number>();
  // By time when it's known: a session that started over numbers its replies
  // from 0 again, and an older one brought back has higher numbers.
  const isNew = (r: TurnReply) => {
    // With nothing acted on yet there's no telling how old an earlier turn is.
    if (!acted) return (since > 0 && r.at > since) || !r.since || r.since === "stopped";
    // Started by this app: it has said nothing before.
    if (acted.n < 0) return true;
    if (!acted.at || !r.at) return other || r.n > acted.n;
    // Entries of one session only go up, whatever the clock did meanwhile.
    if (r.at <= from) return r.n > acted.n && (same || (r.at === from && !other));
    // As many as were settled of that second are the ones that were.
    const nth = (passed.get(r.at) ?? 0) + 1;
    passed.set(r.at, nth);
    return nth > (settled.get(r.at) ?? 0);
  };
  // New to this record, but maybe carried out all the same: by a record that
  // kept no times, or before another session brought it here.
  const doubt = (r: TurnReply) => {
    if (unsure || (since > 0 && (r.at || 0) <= since)) return true;
    if (!acted || acted.n < 0) return false;
    if (!acted.at || !r.at) return other || !!acted.at;
    if (r.at <= from) return true;
    if (same) return !acted.times && r.n <= acted.n;
    return r.at <= acted.at;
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
