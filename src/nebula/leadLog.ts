// What a lead did, for the fold at the foot of its desk (S149): its action
// lines as they came out, what woke it, your answers, and the notes it wrote
// to itself. Threads ending turns and PRs opening aren't here: the desk
// shows those live. Pure, so its tests run under plain Node.
import { LINE_PREFIX } from "./lead.ts";
import { closedQuestions, type Desk, type DeskEntry } from "./leadDesk.ts";
import { DESK_ON, TOP_ASKS_NEWS } from "./leadDeskRules.ts";
import { DROPPED, splitHeld } from "./leadWake.ts";
import { chatPreview, eventText, eventThread, type ChatItem } from "./projectChat.ts";

export interface LogRow {
  key: string;
  /** ms */
  at: number;
  text: string;
  kind: "did" | "woke" | "answer" | "note";
  /** The thread it's about, to open. */
  thread?: string;
  /** The [observatory] line it was read from (leadLogGroups.ts groups by it). */
  line?: string;
  /** The machine that did it. */
  by?: string;
}

const ROUTINE = /^(?:finished|needs you|safe to close|PR opened|CI passed)\b/;
const WOKE = /^(?:failed|stalled|CI failed|DONE |ASK from |exited|lost|from the top lead|bug report)/;
const ANSWER = /^the user /;

/** Newest first. `did` is this app's own record, with the time each thing
 *  happened; a line in it isn't taken from the transcript again, where a
 *  held one lands late. */
export function leadLog(
  entries: readonly DeskEntry[],
  did: readonly { at: number; line: string; by?: string }[],
  notes: readonly Extract<ChatItem, { kind: "pet" }>[],
  desk: Desk,
  name: (agentId: string) => string | undefined = () => undefined,
): LogRow[] {
  const rows: LogRow[] = [];
  const add = (key: string, at: number, line: string, by?: string) => {
    const body = line.slice(LINE_PREFIX.length);
    if (ROUTINE.test(body) || line.startsWith(DESK_ON) || body.startsWith("how your lines arrive changed") || line === TOP_ASKS_NEWS || line === DROPPED || /^your (?:level|personality|instructions)/.test(body)) return;
    const thread = eventThread(line);
    const kind = ANSWER.test(body) ? "answer" : WOKE.test(body) ? "woke" : "did";
    rows.push({ key, at, text: eventText(line, name), kind, ...(thread ? { thread } : {}), ...(by && kind === "did" ? { by } : {}), line });
  };
  const known = new Set(did.map((d) => d.line));
  did.forEach((d, i) => add(`d${d.at}.${i}`, d.at, d.line, d.by));
  for (const e of entries) {
    if (e.kind !== "you" || e.n === 0) continue;
    const { lines } = splitHeld(e.text.trim());
    // The rules sent with a level or the desk run over lines of their own.
    lines.forEach((line, i) => line.startsWith(LINE_PREFIX) && !known.has(line) && add(`e${e.n}.${i}`, e.at * 1000, line));
  }
  for (const n of notes) {
    const text = chatPreview(n.text, 240);
    if (text) rows.push({ key: n.key, at: n.at * 1000, text, kind: "note" });
  }
  for (const q of closedQuestions(desk))
    if (q.state === "settled" && !q.listed) rows.push({ key: `q${q.id}`, at: q.seq[0] * 1000, text: `Settled ${q.name}${q.outcome ? `: ${q.outcome}` : ""}`, kind: "did" });
  return rows.sort((a, b) => b.at - a.at);
}
