// What each lead has said, as read once its turn ended, for its action lines
// (S28). Apart from the reply its chat and badge show (leadCalls.ts), which
// any open view updates: a line is acted on only from a read made of the
// thread as it is now, so words that reached it since are seen first.
import type { TurnReply } from "./leadChat.ts";

export interface LeadTurn {
  /** Everything it has said, oldest first (leadChat.ts turnReplies()). */
  said: TurnReply[];
  /** The status_changed_at of the thread this was read for. */
  of: number;
}

const turns = new Map<string, LeadTurn>();
export const noteTurn = (leadId: string, t: LeadTurn) => void turns.set(leadId, t);
export const turnOf = (leadId: string): LeadTurn | undefined => turns.get(leadId);

/** The last reply acted on: its entry, and when it was said (Unix seconds). */
export interface Acted {
  n: number;
  at?: number;
}

/** What to act on in a lead's turn: its last reply's entry and time, the
 *  status_changed_at it was read at, the words to carry out, and the words
 *  to refuse, with what overtook them. */
export interface ToAct {
  n: number;
  at: number;
  of: number;
  texts: string[];
  overtaken: { text: string; by: keyof typeof OVERTAKEN }[];
}

/** Why an action line isn't carried out, by what came after it was written
 *  and before it ran. */
export const OVERTAKEN = {
  words: "you were sent a message before Observatory got to it; write it again if it still holds",
  stopped: "you were interrupted before Observatory got to it; write it again if it still holds",
  level: "your level changed before Observatory got to it; write it again if it still holds",
};

/** What to act on in a lead's turn that's ended (its thread at rest, and
 *  read since it came to rest): what it has said since the reply acted on
 *  last. That's its last turn, and any before it that only Observatory's own
 *  lines came after (queued ones go in as a turn ends, before it's read
 *  here). What someone's words, an interrupt or a change of its level
 *  (`levelAt`, Unix seconds) came after is overtaken. Null when there's nothing new,
 *  so the same turn seen on two polls acts once. */
export function replyToAct(
  lead: { status: string; archived: boolean; status_changed_at: number } | undefined,
  turn: LeadTurn | undefined,
  was: Acted | undefined,
  levelAt = 0,
): ToAct | null {
  if (!lead || lead.archived || !turn || turn.of !== lead.status_changed_at) return null;
  if (lead.status === "running" || lead.status === "fresh") return null;
  // A mark from before times were kept, past the end of this log, is another
  // session's: nothing in this one has been acted on.
  const acted = was && !was.at && was.n > (turn.said.at(-1)?.n ?? -1) ? undefined : was;
  // By time when it's known: a session that started over numbers its replies
  // from 0 again, and an older one brought back has higher numbers.
  const isNew = (r: TurnReply) => {
    // With nothing acted on yet there's no telling how old an earlier turn is.
    if (!acted) return !r.since || r.since === "stopped";
    return acted.at && r.at ? r.at > acted.at || (r.at === acted.at && r.n > acted.n) : r.n > acted.n;
  };
  const fresh = turn.said.filter(isNew);
  const last = fresh.at(-1);
  if (!last) return null;
  const by = (r: TurnReply) => (r.since === "words" || r.since === "stopped" ? r.since : levelAt > 0 && r.at <= levelAt ? "level" : null);
  const out: ToAct = { n: last.n, at: last.at, of: turn.of, texts: [], overtaken: [] };
  for (const r of fresh) {
    const late = by(r);
    if (late) out.overtaken.push({ text: r.text, by: late });
    else out.texts.push(r.text);
  }
  return out;
}
