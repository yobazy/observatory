// Structured "done" reports from tasks a lead started (S28's START). The
// task is told to end with one DONE line (outcome, a one-line summary, the
// evidence, what blocks it), which the app reads off its last reply and
// passes to the lead, and keeps on the task's card. A task that stops
// without one, because its CLI exited or its thread is gone, is escalated to
// the lead instead (`exited`, `lost`). A task can also ask its lead with an
// ASK LEAD line and end its turn; the lead answers with REPLY, and the app
// wakes the task with the answer through the same queue. This is the pure
// part, kept free of the app so its tests run under plain Node.
//
// The protocol's shape (a report with an outcome, escalation by stop
// reason, ask and reply through turn-end delivery) follows Orca's worker
// orchestration (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/main/runtime/orchestration/
import { LINE_PREFIX, MAX_LINE } from "./lead.ts";

export type Outcome = "done" | "blocked" | "failed";
export const OUTCOMES: Outcome[] = ["done", "blocked", "failed"];

export interface DoneReport {
  outcome: Outcome;
  summary: string;
  evidence?: string;
  blockers?: string;
}

/** What a lead-started task is told, after its brief. */
export const WORKER_RULES = [
  "Your lead started this task. When you've finished, end your last reply with one report line on its own, outside any code block:",
  "DONE <done|blocked|failed>: <what you did, in one line> | evidence: <the PR link, the test result line, or what you checked> | blockers: <what stops you, or none>",
  "Use done when the work is finished, even if it found problems (say which); blocked when someone has to act before you can go on; failed when you couldn't do it at all.",
  "If you need your lead to decide something before you can go on, write one line `ASK LEAD: <your question>` and end your turn. Its answer comes back as your next message.",
].join("\n");

/** Whether the app can read a task's replies, and so its report: only
 *  Claude Code's and Codex's transcripts (a custom harness's aren't known).
 *  Other CLIs aren't asked for one, and aren't missed without one. */
export function canReport(kind: string | null | undefined): boolean {
  return kind === "claude" || kind === "codex";
}

/** The task's brief with the rules after it. */
export function withWorkerRules(brief: string): string {
  return `${brief.trim()}\n\n${WORKER_RULES}`;
}

const FENCE = /^\s*(```|~~~)/;
const LEAD_IN = /^\s*(?:[-*•>]\s+)?/;
const DONE = /^\**DONE\** (done|blocked|failed):\s*(.+)$/i;
const ASK = /^\**ASK LEAD\**:\s*(\S.*)$/;

/** Each line outside code fences, without a list or quote marker. */
function lines(text: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) out.push(raw.replace(LEAD_IN, "").replace(/`/g, "").trim());
  }
  return out;
}

const clean = (s: string | undefined) => {
  const t = s?.replace(/\s+/g, " ").trim();
  return t && !/^(none|n\/a|-)\.?$/i.test(t) ? t : undefined;
};

/** The reply's report: its last DONE line, or null when there's none. */
export function parseDone(text: string): DoneReport | null {
  let found: DoneReport | null = null;
  for (const line of lines(text)) {
    const m = line.match(DONE);
    if (!m) continue;
    const [summary, ...rest] = m[2].split(/\s+\|\s+/);
    const r: DoneReport = { outcome: m[1].toLowerCase() as Outcome, summary: clean(summary) ?? "" };
    for (const part of rest) {
      const f = part.match(/^(evidence|blockers?):\s*(.*)$/i);
      if (!f) continue;
      const v = clean(f[2]);
      if (!v) continue;
      if (f[1].toLowerCase() === "evidence") r.evidence = v;
      else r.blockers = v;
    }
    if (r.summary) found = r;
  }
  return found;
}

/** The questions the reply asks its lead. */
export function parseAskLead(text: string): string[] {
  return lines(text).flatMap((l) => {
    const m = l.match(ASK);
    return m ? [m[1].trim()] : [];
  });
}

const fit = (line: string) => (line.length <= MAX_LINE ? line : `${line.slice(0, MAX_LINE - 1)}…`);

/** The report as the lead hears it:
 *  `[observatory] DONE done: Fix login on fix-login (agent a1): fixed the redirect | evidence: #12 | blockers: none`. */
export function doneLine(title: string, branch: string, agentId: string, r: DoneReport): string {
  const parts = [r.summary, r.evidence && `evidence: ${r.evidence}`, r.blockers && `blockers: ${r.blockers}`].filter(Boolean);
  return fit(`${LINE_PREFIX}DONE ${r.outcome}: ${title} on ${branch} (agent ${agentId}): ${parts.join(" | ")}`);
}

/** A task's question as the lead hears it, with how to answer. */
export function askLeadLine(title: string, agentId: string, question: string): string {
  const tail = ` Answer with REPLY ${agentId}: <answer>`;
  const head = `${LINE_PREFIX}ASK from ${title} (agent ${agentId}): `;
  const room = MAX_LINE - head.length - tail.length;
  const q = question.length > room ? `${question.slice(0, Math.max(0, room - 1))}…` : question;
  return `${head}${q}${tail}`;
}

/** The lead's answer as the task gets it. */
export const replyMessage = (answer: string) => `Your lead answers: ${answer.trim()}`;

// ---- stopping without a report ----

/** Why a lead-started task is escalated: its CLI exited, or its thread is
 *  gone without a report. One that was archived, or whose PR had merged with
 *  it at rest, was closed on purpose and isn't lost (closedNow()). */
export type Stop = "exited" | "lost";

/** How long after a stop the report may still land (the last reply is read
 *  when the turn ends, which can come a moment after the exit). */
export const ESCALATE_GRACE_MS = 30_000;

/** nebula changes a thread's status a moment after the SessionEnd hook of
 *  the exit that changed it (the hook's time is stamped first), so an exit
 *  this close to a status change belongs with it. */
export const EXIT_SLACK_MS = 15_000;

/** The task's current exit, given the one kept so far (`was`), the latest
 *  exit seen for its thread, and the thread's last status change: an exit
 *  counts unless it came before that change (give or take the race above),
 *  and a kept one is over once the thread changes status well after it
 *  (woken again, by a REPLY or a NUDGE). */
export function currentExit(was: number | undefined, exit: number | undefined, changedAt: number | undefined): number | undefined {
  if (was !== undefined && changedAt !== undefined && changedAt > was + EXIT_SLACK_MS) was = undefined;
  if (was !== undefined) return was;
  return exit !== undefined && (changedAt === undefined || exit >= changedAt - EXIT_SLACK_MS) ? exit : undefined;
}

export interface WorkerView {
  /** Its thread as the store has it now; undefined when nebula dropped it. */
  agent?: { archived: boolean; status: string; status_changed_at?: number };
  /** When its CLI was seen to exit: a SessionEnd hook, or a session that
   *  ended with an error code. */
  exitedAt?: number;
  /** When its thread was first seen missing. */
  goneAt?: number;
  /** It was closed on purpose when last seen (closedNow()). */
  closed?: boolean;
  reported: boolean;
  /** When its latest report was read. */
  reportedAt?: number;
  escalated?: Stop;
}

/** Whether a thread seen now is closed on purpose: archived (by the lead's
 *  ARCHIVE, by you, or by the app), or at rest with its PR merged, which is
 *  when the app removes its worktree and the thread with it. Kept on the
 *  task, since a thread that's gone can't be asked. */
export function closedNow(agent: { archived: boolean; status: string }, prState: string | undefined): boolean {
  return agent.archived || (prState === "merged" && !["fresh", "running", "needs_feedback"].includes(agent.status));
}

/** What a look at a task's thread changes on its record: when it went
 *  missing, and whether it had been closed by then. */
export function goneMarks(
  rec: { at: number; goneAt?: number; closed?: boolean },
  agent: { archived: boolean; status: string } | undefined,
  prState: string | undefined,
  now: number,
  arrivalMs: number,
): { goneAt?: number; closed?: boolean } {
  if (!agent) return rec.goneAt === undefined && now - rec.at > arrivalMs ? { goneAt: now } : {};
  // One the lead removed can still be listed for a moment, at rest.
  const closed = closedNow(agent, prState) || (!!rec.closed && !["fresh", "running", "needs_feedback"].includes(agent.status));
  return { ...(rec.goneAt !== undefined ? { goneAt: undefined } : {}), ...(closed !== !!rec.closed ? { closed } : {}) };
}

/** A reply can reach the log a moment after its thread stops: a read that
 *  found no report looks again this long after the one before. */
export const LOOK_AGAIN_MS = [2_000, 5_000, 15_000];

/** The reads so far of a turn that ended with no report found, by the turn
 *  (its status_changed_at). */
export interface Looks {
  turn: number;
  tries: number;
  at: number;
}

/** Whether a thread at rest is due a read of its last reply: once for each
 *  turn (`readAt`, kept once its looks are over, so a restart between them
 *  starts again), and again while nothing was found. `stirred`: it worked since the
 *  last read, though its turn's time didn't move (a status the app read off
 *  its terminal, programStatusWatch.ts). */
export function readDue(o: { readAt?: number; turn: number; looks?: Looks; stirred?: boolean }, now: number): boolean {
  if (o.stirred) return true;
  if (o.readAt === o.turn) return false;
  const l = o.looks;
  return !l || l.turn !== o.turn || now - l.at >= LOOK_AGAIN_MS[l.tries - 1];
}

/** What's new in a reply just read (`at`: when it was said, Unix seconds):
 *  its report, else its question. Nothing when it's the reply read last time
 *  (`lastKey`), or, with none read since the app started, the report already
 *  kept, unless it was said again since. */
export function newsIn(
  reply: { text: string; at: number } | null,
  lastKey: string | undefined,
  kept: (DoneReport & { at: number }) | undefined,
): { key: string; report: DoneReport | null; question?: string } {
  const text = reply?.text;
  const key = reply ? `${reply.at}:${reply.text.length}:${reply.text.slice(-200)}` : "";
  if (!reply || !text || key === lastKey) return { key, report: null };
  const report = parseDone(text);
  const same = (r: DoneReport) => !!kept && reply.at * 1000 <= kept.at && (["outcome", "summary", "evidence", "blockers"] as const).every((k) => r[k] === kept[k]);
  if (report) return { key, report: lastKey === undefined && same(report) ? null : report };
  return { key, report: null, question: parseAskLead(text).at(-1) };
}

/** Whether to escalate a task now, and why; null when it reported, was
 *  escalated already, or is still within the grace. */
export function escalation(v: WorkerView, now: number): Stop | null {
  if (v.escalated) return null;
  if (v.goneAt !== undefined) return !v.reported && !v.closed && now - v.goneAt >= ESCALATE_GRACE_MS ? "lost" : null;
  // A report read before the exit (an earlier turn's, and the task was
  // nudged again since) doesn't speak for the turn the exit cut short.
  if (v.reported && (v.reportedAt === undefined || v.exitedAt === undefined || v.reportedAt >= v.exitedAt)) return null;
  if (v.exitedAt === undefined || now - v.exitedAt < ESCALATE_GRACE_MS || !v.agent || v.agent.archived) return null;
  // A thread at rest whose session ended was put to sleep (nebula reaps idle
  // sessions), not lost mid-work: its turn's end already reached the lead.
  // Finished by the exit itself (within moments of it) is mid-work, unless
  // its report was read since that turn ended: then it had said its piece.
  const changed = v.agent.status_changed_at;
  const spoke = v.reported && v.reportedAt !== undefined && changed !== undefined && v.reportedAt >= changed;
  const rested = v.agent.status === "finished" && (changed === undefined || spoke || v.exitedAt - changed > EXIT_SLACK_MS);
  return rested ? null : "exited";
}

/** The escalation as the lead hears it. */
export function escalationLine(stop: Stop, title: string, branch: string, agentId: string): string {
  const why = stop === "exited" ? "its session exited without a DONE report" : "its thread is gone without a DONE report";
  return fit(`${LINE_PREFIX}${stop}: ${title} on ${branch} (agent ${agentId}): ${why}; check its branch, then restart or reassign it`);
}

/** The report on a task's card, in words: "Done: fixed the redirect". */
export function reportText(r: DoneReport): string {
  const word = r.outcome === "done" ? "Done" : r.outcome === "blocked" ? "Blocked" : "Failed";
  return `${word}: ${r.summary}`;
}
