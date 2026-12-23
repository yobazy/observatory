// leadReport.ts wired to the app: a lead's ARCHIVE reads each thread's reply
// afresh and waits on a thread you may still want, and its REPORT goes to
// Observatory's own lead.
import { allCards } from "./cards";
import { bugReportLine, isObservatory, leadName, leadState } from "./lead";
import { draftFor } from "./drafts";
import { tasksOf, type DecideContext, type LeadAction } from "./leadActions";
import { archiveHold, archiveHoldLine, archiveRefusal, type ArchiveFacts } from "./leadReport";
import { getState, type State } from "./store";
import { handNow } from "./leadHandNow";
import { addLater, syncActs } from "./leadSharedBook";
import { laterDone, type Later } from "./leadShared";
import { logHandoff } from "./traffic";
import type { Agent } from "./types";
import { closeThread, readTurnNow, safeMark } from "./verdicts";

/** Each thread a reply's ARCHIVE lines name in the lead's project, read
 *  now: null when its reply says ✅ Safe to close, else why not. */
export async function archiveChecks(projectId: string, actions: LeadAction[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (const a of actions) {
    if (a.kind !== "archive" || out.has(a.agentId)) continue;
    const s = getState();
    const t = s.agents[a.agentId];
    if (!t || t.archived || s.worktrees[t.worktree_id]?.project_id !== projectId) continue;
    const turn = await readTurnNow(t).catch(() => null);
    out.set(a.agentId, archiveRefusal(t.status, turn ? (turn.saidEnd ?? turn.said ?? "") : null));
  }
  return out;
}

/** What archiveHold() goes by, of a thread as it is now. */
function archiveFacts(projectId: string, a: Agent, now: number): ArchiveFacts {
  const s = getState();
  const sel = s.selectedSession;
  // In a serve's copy, what the apps hold it for.
  const hand = handNow()?.holds(a.id);
  return {
    own: tasksOf(projectId).some((t) => t.agentId === a.id),
    open: (!!sel && "Agent" in sel && sel.Agent === a.id) || !!hand?.has("open"),
    pinned: !!s.prefs.pinnedTasks?.[a.worktree_id]?.includes(a.id) || !!hand?.has("pinned"),
    flagged: (!!s.prefs.followUps?.[a.id] && !s.prefs.autoFollowUps?.[a.id]) || !!hand?.has("flagged"),
    queued: !!s.queue[a.id]?.length || !!hand?.has("queued"),
    draft: draftFor(a.id) !== "" || !!hand?.has("draft"),
    rested: now - a.status_changed_at,
  };
}

/** A lead's ARCHIVE of a thread that said ✅ Safe to close: closed now, or
 *  (thrown, for the lead to hear) held while you may still want it, and
 *  closed after its rest if nothing has happened in it since. */
export async function archiveForLead(leadId: string, projectId: string, agentId: string, { n, at }: { n: number; at: number }) {
  const a = getState().agents[agentId];
  if (!a) throw new Error("that thread is gone");
  const hold = archiveHold(archiveFacts(projectId, a, Date.now()));
  if (!hold) return closeThread(a);
  if (hold.retry !== null) await archiveLater({ leadId, projectId, agentId, n, at, restedSince: a.status_changed_at }, hold.retry);
  throw new Error(archiveHoldLine(hold));
}

type Waiting = Extract<Later, { kind: "archive" }>;
const archiveLater = (w: Pick<Waiting, "leadId" | "projectId" | "agentId" | "restedSince" | "n" | "at">, wait: number) =>
  addLater(w.leadId, { ...w, by: undefined, id: `${w.agentId}|${w.restedSince}|${Date.now()}`, kind: "archive", noted: Date.now(), due: Date.now() + wait });

/** A held ARCHIVE whose time has come: closed, or held again while you may
 *  still want it. What stopped it, when that was a word of yours (`may`). */
export async function archiveNow(l: Waiting, may: (l: Waiting) => Promise<string | null>): Promise<string | null> {
  await handNow()?.refresh();
  const a = getState().agents[l.agentId];
  // Worked again, closed or gone since: no longer the thread that was asked about.
  if (a && !a.archived && a.status_changed_at === l.restedSince) {
    const stopped = await may(l);
    if (stopped) return stopped;
    const hold = archiveHold(archiveFacts(l.projectId, a, Date.now()));
    if (!hold) await closeThread(a);
    else if (hold.retry !== null) await archiveLater(l, hold.retry);
  }
  await syncActs(l.leadId, (s) => laterDone(s, l.id, Date.now()));
  return null;
}

/** Every thread as decide() sees it: its project, and whether it said ✅
 *  Safe to close, by the fresh check where archiveChecks() made one. */
export function threadsFor(s: Pick<State, "agents" | "worktrees">, checked: Map<string, string | null>): DecideContext["threads"] {
  const out: DecideContext["threads"] = {};
  for (const x of Object.values(s.agents)) {
    const why = checked.get(x.id);
    const safe = checked.has(x.id) ? why === null : !!safeMark(x);
    out[x.id] = { projectId: s.worktrees[x.worktree_id]?.project_id ?? null, archived: x.archived, safe, ...(why ? { unsafe: why } : {}) };
  }
  return out;
}

/** Observatory's own project lead, which other leads' REPORTs go to. */
export function observatoryLead(): { agentId: string; running: boolean; name: string } | null {
  const s = getState();
  for (const [projectId, card] of Object.entries(allCards())) {
    const p = s.projects[projectId];
    if (card.lead && p && isObservatory(p)) return { agentId: card.lead.agentId, running: leadState(card.lead, s.agents) === "running", name: leadName(p.name) };
  }
  return null;
}

/** Send a lead's REPORT to Observatory's lead through `tell` (batched with
 *  its other lines), logged as a handoff; the name of the lead it went to. */
export async function fileReport(projectId: string, leadId: string, text: string, tell: (agentId: string, lines: string[]) => Promise<unknown>) {
  const to = observatoryLead();
  if (!to?.running) throw new Error("Observatory's lead isn't running; tell the user");
  await tell(to.agentId, [bugReportLine(leadName(getState().projects[projectId]?.name ?? ""), leadId, text)]);
  void logHandoff({ from: leadId, to: to.agentId, text });
  return to.name;
}
