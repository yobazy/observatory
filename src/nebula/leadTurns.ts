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

/** The last reply acted on: its entry, and when it was said (Unix seconds). */
export interface Acted {
  n: number;
  at?: number;
  session?: string | null;
  /** How far each of the latest sessions has been read. */
  read?: ReadTo[];
}

/** How far a session was read when a turn of it was claimed: its highest
 *  entry and its latest time, which aren't one reply's when the clock was set
 *  back. A reply past neither has been acted on, or was too old to be. */
export interface ReadTo {
  session: string;
  n: number;
  at: number;
}
const KEEP_READ = 20;

/** What to act on in a lead's turn: its last reply's entry and time, the
 *  words to carry out, and the words to refuse, with what overtook them. */
export interface ToAct {
  n: number;
  at: number;
  session?: string | null;
  read?: ReadTo[];
  texts: string[];
  overtaken: { text: string; by: keyof typeof OVERTAKEN }[];
}

/** The mark a claimed turn leaves in the lead's record. */
export const actedOn = ({ n, at, session, read }: Acted): Acted => ({ n, at, session, ...(read ? { read } : {}) });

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
  const reads = was?.read ?? [];
  const readTo = reads.find((x) => x.session === turn.session) ?? (same && acted ? { n: acted.n, at: acted.at ?? 0 } : undefined);
  // Entries of one session go up whatever the clock did meanwhile, and times
  // go up when a log is numbered afresh: past either, it wasn't there before.
  const past = (r: TurnReply, to: { n: number; at: number }) => r.n > to.n || (to.at > 0 && r.at > to.at);
  const latest = Math.max(0, ...reads.map((x) => x.at));
  // By time when it's known: a session that started over numbers its replies
  // from 0 again, and an older one brought back has higher numbers.
  const isNew = (r: TurnReply) => {
    // With nothing acted on yet there's no telling how old an earlier turn is.
    if (!acted) return (since > 0 && r.at > since) || !r.since || r.since === "stopped";
    // Started by this app: it has said nothing before.
    if (acted.n < 0) return true;
    if (readTo && !past(r, readTo)) return false;
    if (same) return true;
    if (acted.at && r.at) return r.at > acted.at || (r.at === acted.at && !other && r.n > acted.n);
    return other || r.n > acted.n;
  };
  // The same second as the one acted on, or before it by a clock set back: it
  // may be that one or an earlier one, renumbered. In another session, so may
  // one from before the latest time read in any.
  const doubt = (r: TurnReply) =>
    unsure || (!!acted?.at && (r.at === acted.at || (same && r.at < acted.at))) || (since > 0 && (r.at || 0) <= since) || (other && (!(acted?.at && r.at) || r.at <= latest));
  const fresh = turn.said.filter(isNew);
  const last = fresh.at(-1);
  if (!last) return null;
  const by = (r: TurnReply) => (r.since === "words" || r.since === "stopped" ? r.since : levelAt > 0 && r.at <= levelAt ? "level" : doubt(r) ? "unsure" : null);
  const out: ToAct = { n: last.n, at: last.at, texts: [], overtaken: [] };
  if (turn.session) {
    const { session } = turn;
    const n = Math.max(readTo?.n ?? -1, ...turn.said.map((r) => r.n));
    const at = Math.max(readTo?.at ?? 0, ...turn.said.map((r) => r.at || 0));
    Object.assign(out, { session, read: [...reads.filter((x) => x.session !== session), { session, n, at }].slice(-KEEP_READ) });
  }
  for (const r of fresh) {
    const late = by(r);
    if (late) out.overtaken.push({ text: r.text, by: late });
    else out.texts.push(r.text);
  }
  return out;
}
