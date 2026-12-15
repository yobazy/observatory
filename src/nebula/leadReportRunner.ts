// leadReport.ts wired to the app: a lead's ARCHIVE reads each thread's reply
// afresh, and its REPORT goes to Observatory's own lead.
import { allCards } from "./cards";
import { bugReportLine, isObservatory, leadName, leadState } from "./lead";
import type { DecideContext, LeadAction } from "./leadActions";
import { archiveRefusal } from "./leadReport";
import { getState, type State } from "./store";
import { logHandoff } from "./traffic";
import { readTurnNow, safeMark } from "./verdicts";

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
