// What a lead suggests for a bigger task (S207, leadPlans.ts), in the app:
// the drafts waiting on you, and adding one or saying no.
import { useMemo } from "react";
import { markAnswered, isAnswered, useLeadActs } from "./leadActions";
import { answerShared } from "./leadBook";
import { useLeads } from "./leadCalls";
import type { LeadEntry } from "./leadChat";
import { noteDid } from "./leadDeskStore";
import { openAsks, type OpenAsk } from "./leadOpenAsks";
import { addPlan, idFrom, isAdded, planAnswer, stepsFor, type PlanAsk } from "./leadPlans";
import { tell } from "./leadRunner";
import { getState, useAppState } from "./store";
import { placeOfProject, workspacesIn, type Workspace } from "./workspaces";
import { changeWorkspaces } from "./workspaceStore";

export type OpenPlan = OpenAsk & { ask: PlanAsk };
export interface Draft {
  lead: LeadEntry;
  open: OpenPlan;
  /** The workspace its step is for. */
  ws?: Workspace;
}

export const isPlan = (o: OpenAsk): o is OpenPlan => o.ask.kind === "plan";

/** What leads suggest that you haven't answered, oldest first. */
export function useDrafts(): Draft[] {
  const leads = useLeads();
  const acts = useLeadActs();
  const state = useAppState();
  return useMemo(() => {
    const list = workspacesIn(state.prefs);
    return leads
      .flatMap((lead) => (lead.acts && lead.projectId ? openAsks(lead.agentId, lead.projectId, state, acts).filter(isPlan).map((open) => ({ lead, open, ws: stepsFor(open.ask, list) })) : []))
      .sort((a, b) => (a.open.at ?? 0) - (b.open.at ?? 0));
  }, [leads, acts, state]);
}

/** Add what a lead suggests, as `as` when you changed it, or say no (null);
 *  the lead hears which. Added first, under an id of its own, so one that
 *  doesn't save can be tried again and none is added twice. Resolves to the
 *  workspace it's in, or null. Throws when it didn't go. */
export async function answerPlan(leadId: string, projectId: string | null, { key, ask }: OpenPlan, as: PlanAsk | null): Promise<string | null> {
  const s = getState();
  const project = projectId ? s.projects[projectId] : undefined;
  let where: string | null = null;
  if (as) {
    if (!project) throw new Error("its project isn't here right now");
    const place = placeOfProject(s, project);
    if (!(await changeWorkspaces((list) => addPlan(list, as, key, place, Date.now())))) throw new Error("it couldn't be saved");
    const list = workspacesIn(getState().prefs);
    if (!isAdded(key, list)) throw new Error("the workspace it's for isn't here any more");
    where = as.plan === "task" ? idFrom(key) : (stepsFor(as, list)?.id ?? null);
  }
  const changed = !!as && JSON.stringify(as) !== JSON.stringify(ask);
  await answerShared(leadId, key, async () => {
    if (isAnswered(key)) return;
    markAnswered(key);
    const line = planAnswer(ask, !!as, changed);
    noteDid(leadId, [line]);
    await tell(leadId, [line]);
  });
  return where;
}
