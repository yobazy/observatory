// Wires workerReport.ts to the app, from the lead runner's tick: reads each
// lead-started task's last reply when its turn ends, keeps its DONE report on
// the task and passes it (and any ASK LEAD question) to the lead, and
// escalates a task that stops without a report: `exited` once its CLI is
// seen to exit (a SessionEnd hook, or a session ending with an error code;
// nebula putting an idle session to sleep doesn't count), `lost` once its
// thread is gone with nothing having closed it. Replies are read from the same transcript the
// Read view uses, so only Claude Code and Codex tasks can report.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { onAnySessionExit } from "./taps";
import { isMine } from "./leadBook";
import { patchTask as patch } from "./leadSharedBook";
import { lastReply } from "./leadChat";
import { ARRIVAL_MS, leadActs, updateLeadActs, type LeadTask } from "./leadActions";
import { projectLanded } from "./landed";
import { getState } from "./store";
import { sessionExit } from "./statusHooksRunner";
import type { Transcript } from "./transcript";
import {
  askLeadLine,
  canReport,
  currentExit,
  doneLine,
  escalation,
  escalationLine,
  goneMarks,
  LOOK_AGAIN_MS,
  newsIn,
  readDue,
  replyMessage,
  type Looks,
} from "./workerReport.ts";
import { asleepWith, enqueue, limitHeld } from "./queue";
import { stillOpen } from "./leadFinishedRunner";

/** Sessions that ended with an error code, by agent id: when. */
const crashed = new Map<string, number>();
let tapped = false;
const reading = new Set<string>();
/** Per task, a mark of the reply last read (its length and end). */
const lastRead = new Map<string, string>();
/** Per task, the reads of its latest turn that found no report. */
const looks = new Map<string, Looks>();
/** Tasks seen working since their last read. */
const stirred = new Set<string>();

/** Whether a task of `leadId`'s has an ASK LEAD question open to it: a
 *  REPLY needs one. */
export function openAsk(leadId: string, agentId: string): boolean {
  return leadActs().tasks.some((t) => t.leadId === leadId && t.agentId === agentId && !!t.asked);
}

/** Wake a task with its lead's answer, and close its question: a second
 *  REPLY to it is refused. Resolves with why it's held at a usage limit, or null. */
export async function sendReply(leadId: string, agentId: string, answer: string) {
  const how = await enqueue(getState().agents[agentId], replyMessage(answer), { stay: true, room: true, from: leadId });
  updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.leadId === leadId && t.agentId === agentId ? { ...t, asked: undefined } : t)) }));
  return how === "queued" ? (limitHeld(agentId) ?? asleepWith(agentId)) : null;
}

async function lastSaid(agentId: string): Promise<{ text: string; at: number } | null> {
  const a = getState().agents[agentId];
  if (!a?.session_id || !canReport(a.custom_harness ?? a.kind)) return null;
  if (isPreview()) return null;
  // Only its newest messages: this is read again while it finds no report.
  const t = await invoke<Transcript | null>("thread_transcript", { session: a.session_id, from: null, kind: a.kind, last: 10, talk: true }).catch(() => null);
  return lastReply(t?.entries);
}

/** Tells a lead once (leadTell.ts tellNews()). */
type Tell = (leadId: string, key: string, lines: string[]) => Promise<boolean>;
/** Stops being told of. */
const stopping = new Set<string>();

/** Read the task's turn that just ended: its report, or its question. */
async function readTurn(rec: LeadTask, at: number, tell: Tell) {
  const id = rec.agentId!;
  reading.add(id);
  try {
    const read = await lastSaid(id);
    // A status change with nothing new said (a permission prompt before the
    // task wrote anything): the reply read last time isn't passed on again.
    const { key, report, question } = newsIn(read, lastRead.get(id), rec.report);
    const s = getState();
    const a = s.agents[id];
    const branch = (a && s.worktrees[a.worktree_id]?.branch) || rec.branch;
    const name = a?.name ?? rec.branch;
    const lines: string[] = [];
    const p: Partial<LeadTask> = {};
    if (report) {
      p.report = { ...report, at: Date.now() };
      p.asked = undefined;
      lines.push(doneLine(name, branch, id, report));
    } else if (question && question !== rec.asked?.question) {
      p.asked = { question, at: Date.now() };
      lines.push(askLeadLine(name, id, question));
    }
    const was = looks.get(id);
    // Still at work by its own log: however often it's looked at, there's more to come.
    const tries = (await stillOpen(a)) ? 1 : (was?.turn === at ? was.tries : 0) + 1;
    // Told first: a copy that stops before it's noted leaves it to be read again.
    if (lines.length && !(await tell(rec.leadId, `${rec.taskId}|${key}`, lines))) return;
    if (read) lastRead.set(id, key);
    if (report || question || tries > LOOK_AGAIN_MS.length) {
      looks.delete(id);
      p.readAt = at;
    } else looks.set(id, { turn: at, tries, at: Date.now() });
    patch(rec.taskId, p);
  } catch {
    // Its lead's machine is out of reach: read again at the next look.
  } finally {
    reading.delete(id);
  }
}

/** One look at every lead-started task: called on each lead runner tick. */
export function followReports(tell: Tell, now = Date.now()) {
  if (!tapped) {
    tapped = true;
    onAnySessionExit((session, code) => {
      if ("Agent" in session && code !== null && code !== 0) crashed.set(session.Agent, Date.now());
    });
  }
  const s = getState();
  if (!s.loaded || s.link.state !== "connected") return;
  for (const rec of leadActs().tasks) {
    const id = rec.agentId;
    // Only tasks whose START asked for a report: one started before reports
    // existed, long archived, isn't lost. Any task may report again after a
    // report (nudged after CI failed, say): the newest one wins.
    // The copy that holds the lead reads them, whichever started them.
    if (!id || !rec.reports || !isMine(rec.leadId)) continue;
    const a = s.agents[id];
    // A CLI whose replies can't be read wasn't asked for a report, and isn't
    // missed without one: settled for good once its thread is seen.
    if (a && !canReport(a.custom_harness ?? a.kind)) {
      patch(rec.taskId, { reports: false });
      continue;
    }
    const p: Partial<LeadTask> = {};
    const pr = a ? s.prs[a.worktree_id] : undefined;
    // Gone only once its machine's threads are in: until then it's just not here yet.
    if (a || projectLanded(s, rec.projectId)) Object.assign(p, goneMarks(rec, a, pr?.kind === "found" ? pr.pr.state : undefined, now, ARRIVAL_MS));
    // The later of the two: an old hook exit mustn't hide a newer crash.
    const exits = [sessionExit(id)?.at, crashed.get(id)].filter((t): t is number => t !== undefined);
    // Only an exit in its current turn counts (one before it was woken again
    // is over), but the SessionEnd hook is stamped a moment before nebula's
    // status change it causes: currentExit() allows for that.
    const exitedAt = currentExit(rec.exitedAt, exits.length ? Math.max(...exits) : undefined, a?.status_changed_at);
    if (exitedAt !== rec.exitedAt) p.exitedAt = exitedAt;
    if (Object.keys(p).length) patch(rec.taskId, p);
    const view = { ...rec, ...p };
    // A turn that ended: read its last reply, again while it holds no report
    // (archived meanwhile or not: what it said still counts).
    const resting = a?.status === "finished" || a?.status === "needs_feedback";
    if (a && !resting && !a.archived) {
      looks.delete(id);
      stirred.add(id);
    }
    if (a && resting && !reading.has(id) && readDue({ readAt: rec.readAt, turn: a.status_changed_at, looks: looks.get(id), stirred: stirred.has(id) }, now)) {
      stirred.delete(id);
      void readTurn(view, a.status_changed_at, tell);
      continue;
    }
    if (reading.has(id)) continue;
    const stop = escalation(
      { agent: a, exitedAt: view.exitedAt, goneAt: view.goneAt, closed: view.closed, reported: !!view.report, reportedAt: view.report?.at, escalated: view.escalated },
      now,
    );
    if (!stop || (stop === "lost" && !projectLanded(s, rec.projectId))) continue;
    if (stopping.has(rec.taskId)) continue;
    stopping.add(rec.taskId);
    const branch = (a && s.worktrees[a.worktree_id]?.branch) || rec.branch;
    void tell(rec.leadId, `${rec.taskId}|${stop}`, [escalationLine(stop, a?.name ?? rec.branch, branch, id)])
      .then((went) => went && patch(rec.taskId, { escalated: stop }), () => {})
      .finally(() => stopping.delete(rec.taskId));
  }
}
