// Wires workerReport.ts to the app, from the lead runner's tick: reads each
// lead-started task's last reply when its turn ends, keeps its DONE report on
// the task and passes it (and any ASK LEAD question) to the lead, and
// escalates a task that stops without a report: `exited` once its CLI is
// seen to exit (a SessionEnd hook, or a session ending with an error code;
// nebula putting an idle session to sleep doesn't count), `lost` once its
// thread is gone or archived. Replies are read from the same transcript the
// Read view uses, so only Claude Code and Codex tasks can report.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { onAnySessionExit } from "./taps";
import { lastReply } from "./leadChat";
import { ARRIVAL_MS, leadActs, updateLeadActs, type LeadTask } from "./leadActions";
import { getState } from "./store";
import { sessionExit } from "./statusHooksRunner";
import type { Transcript } from "./transcript";
import {
  askLeadLine,
  doneLine,
  escalation,
  escalationLine,
  parseAskLead,
  parseDone,
  replyMessage,
} from "./workerReport.ts";
import { enqueue } from "./queue";

/** Sessions that ended with an error code, by agent id: when. */
const crashed = new Map<string, number>();
let tapped = false;
const reading = new Set<string>();
/** Per task, a mark of the reply last read (its length and end). */
const lastRead = new Map<string, string>();

/** Whether a task of `leadId`'s has an ASK LEAD question open to it: a
 *  REPLY needs one. */
export function openAsk(leadId: string, agentId: string): boolean {
  return leadActs().tasks.some((t) => t.leadId === leadId && t.agentId === agentId && !!t.asked);
}

/** Wake a task with its lead's answer, and close its question: a second
 *  REPLY to it is refused. */
export async function sendReply(leadId: string, agentId: string, answer: string) {
  await enqueue(getState().agents[agentId], replyMessage(answer), { stay: true });
  updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.leadId === leadId && t.agentId === agentId ? { ...t, asked: undefined } : t)) }));
}

function patch(taskId: string, p: Partial<LeadTask>) {
  updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.taskId === taskId ? { ...t, ...p } : t)) }));
}

async function lastText(agentId: string): Promise<string | null> {
  const a = getState().agents[agentId];
  if (!a?.session_id || (a.kind !== "claude" && a.kind !== "codex")) return null;
  if (isPreview()) return null;
  const t = await invoke<Transcript | null>("thread_transcript", { session: a.session_id, from: null, kind: a.kind }).catch(() => null);
  return lastReply(t?.entries)?.text ?? null;
}

/** Read the task's turn that just ended: its report, or its question. */
async function readTurn(rec: LeadTask, at: number, tell: (leadId: string, lines: string[]) => unknown) {
  const id = rec.agentId!;
  reading.add(id);
  try {
    const read = await lastText(id);
    // A status change with nothing new said (a permission prompt before the
    // task wrote anything): the reply read last time isn't passed on again.
    const key = read ? `${read.length}:${read.slice(-200)}` : "";
    const text = read && lastRead.get(id) !== key ? read : null;
    if (read) lastRead.set(id, key);
    const s = getState();
    const a = s.agents[id];
    const branch = (a && s.worktrees[a.worktree_id]?.branch) || rec.branch;
    const name = a?.name ?? rec.branch;
    const lines: string[] = [];
    const p: Partial<LeadTask> = { readAt: at };
    const report = text ? parseDone(text) : null;
    if (report) {
      p.report = { ...report, at: Date.now() };
      p.asked = undefined;
      lines.push(doneLine(name, branch, id, report));
    } else {
      const q = text ? parseAskLead(text).at(-1) : undefined;
      if (q && q !== rec.asked?.question) {
        p.asked = { question: q, at: Date.now() };
        lines.push(askLeadLine(name, id, q));
      }
    }
    patch(rec.taskId, p);
    if (lines.length) await tell(rec.leadId, lines);
  } finally {
    reading.delete(id);
  }
}

/** One look at every lead-started task: called on each lead runner tick. */
export function followReports(tell: (leadId: string, lines: string[]) => unknown, now = Date.now()) {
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
    // existed, long archived, isn't lost. A task that said it's done is done;
    // one blocked or failed may go on (its lead answered, say) and report again.
    if (!id || !rec.reports || rec.report?.outcome === "done" || rec.escalated) continue;
    const a = s.agents[id];
    const p: Partial<LeadTask> = {};
    const gone = !a || a.archived;
    if (gone && rec.goneAt === undefined && now - rec.at > ARRIVAL_MS) p.goneAt = now;
    if (!gone && rec.goneAt !== undefined) p.goneAt = undefined;
    // Only an exit in its current turn counts: one before it was woken again
    // (a REPLY after it slept) is over.
    // The later of the two: an old hook exit mustn't hide a newer crash.
    const exits = [sessionExit(id)?.at, crashed.get(id)].filter((t): t is number => t !== undefined);
    const exit = exits.length ? Math.max(...exits) : undefined;
    const current = exit !== undefined && (!a || exit >= a.status_changed_at);
    if (current && rec.exitedAt === undefined) p.exitedAt = exit;
    if (rec.exitedAt !== undefined && a && a.status_changed_at > rec.exitedAt) p.exitedAt = undefined;
    if (Object.keys(p).length) patch(rec.taskId, p);
    const view = { ...rec, ...p };
    // A turn that ended: read its last reply once.
    if (a && !a.archived && (a.status === "finished" || a.status === "needs_feedback") && rec.readAt !== a.status_changed_at && !reading.has(id)) {
      void readTurn(view, a.status_changed_at, tell);
      continue;
    }
    if (reading.has(id)) continue;
    const stop = escalation({ agent: a, exitedAt: view.exitedAt, goneAt: view.goneAt, reported: !!view.report, escalated: view.escalated }, now);
    if (!stop) continue;
    patch(rec.taskId, { escalated: stop });
    const branch = (a && s.worktrees[a.worktree_id]?.branch) || rec.branch;
    void tell(rec.leadId, [escalationLine(stop, a?.name ?? rec.branch, branch, id)]);
  }
}
