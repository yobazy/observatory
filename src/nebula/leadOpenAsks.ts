// A lead's asks to merge or archive (S28) that still wait on your Yes or No:
// the latest asking of each, unanswered, and still there to do. A PR that
// merged, or a thread that's gone, takes its ask with it, so the lead never
// has to come back to withdraw one.
import { actionName, askKey, outcomesOf, type AskAction, type LeadActs } from "./leadActions";
import type { State } from "./store";

type Facts = Pick<State, "agents" | "worktrees" | "prs">;

/** Why an ask can't be answered any more, from what's happened since: its
 *  PR merged or closed, or its thread archived or gone. */
export function settledWhy(a: AskAction, projectId: string | null, s: Facts): string | null {
  if (a.what === "archive") {
    const t = s.agents[a.agentId];
    return !t ? "That thread is gone" : t.archived ? "Archived" : null;
  }
  for (const w of Object.values(s.worktrees)) {
    const p = w.project_id === projectId ? s.prs[w.id] : undefined;
    if (p?.kind === "found" && p.pr.number === a.pr && (p.pr.state === "merged" || p.pr.state === "closed")) return `#${a.pr} is ${p.pr.state}`;
  }
  return null;
}

export interface OpenAsk {
  ask: AskAction;
  /** The reply that asked it, and when (Unix seconds). */
  n: number;
  at: number | undefined;
  key: string;
}

export function openAsks(leadId: string, projectId: string | null, s: Facts, acts: LeadActs): OpenAsk[] {
  const latest = new Map<string, OpenAsk>();
  const answered = new Set<string>();
  for (const o of outcomesOf(leadId, acts))
    for (const ask of o.asks) {
      const key = askKey(leadId, o.n, ask, o.at);
      if (acts.answered.includes(key)) answered.add(actionName(ask));
      latest.set(actionName(ask), { ask, n: o.n, at: o.at, key });
    }
  return [...latest].flatMap(([name, a]) => (answered.has(name) || settledWhy(a.ask, projectId, s) ? [] : [a]));
}
