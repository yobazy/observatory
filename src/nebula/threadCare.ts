// A thread's care and its project's permissions as the app reads them: the
// store and the cards handed to the pure resolvers (care.ts effectiveCare,
// cards.ts projectPermissions), so the review runner, New task, the row
// menu and the chips all agree.
import { carefulChecked, careOf, effectiveCare, type CareDefault, type CareSource } from "./care";
import { allCards, projectCare, projectPermissions, type Cards, type PermissionLevel } from "./cards";
import { allLeadIds } from "./workspaceLead";
import { projectOfWorktree, type State } from "./store";

/** The project a thread is in, by its worktree. */
export function projectOfAgent(s: State, agentId: string) {
  const a = s.agents[agentId];
  return a ? projectOfWorktree(s, a.worktree_id) : undefined;
}

/** A thread's level and where it comes from: its own, its project's, the
 *  app's. A lead is never checked, so the defaults don't reach it. */
export function threadCare(s: State, agentId: string, cards: Cards = allCards()): { level: CareDefault; from: CareSource } {
  if (allLeadIds(cards, s.prefs).has(agentId)) return effectiveCare(careOf(s.prefs, agentId), undefined, undefined);
  const project = projectOfAgent(s, agentId);
  return effectiveCare(careOf(s.prefs, agentId), project ? cards[project.id]?.care : undefined, s.prefs.careDefault);
}

/** The care a new thread in `projectId` starts with when you pick none. */
export function newThreadCare(s: State, projectId: string | null | undefined, cards: Cards = allCards()) {
  return projectCare(projectId ? cards[projectId] : null, s.prefs.careDefault);
}

/** The level whose line that thread's first prompt gets (care.ts
 *  withCareLine): Careful only where it will be checked (carefulChecked), so
 *  a thread isn't left holding its PR draft for a review that never comes. */
export function newThreadCareLine(s: State, projectId: string | null | undefined, cards: Cards = allCards()): CareDefault {
  const care = newThreadCare(s, projectId, cards);
  const off = !!projectId && cards[projectId]?.reviewOff === true;
  return care.level === "careful" && !carefulChecked(care, off) ? "standard" : care.level;
}

/** How a project's threads get their tool calls approved, and from where. */
export function permissionsOf(s: State, projectId: string, cards: Cards = allCards()): { level: PermissionLevel; from: "project" | "global" } {
  return projectPermissions(cards[projectId], s.prefs.permissionsDefault);
}
