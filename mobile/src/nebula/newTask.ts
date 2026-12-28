// Starting a task from the phone: the same requests the desktop's New task
// makes (LaunchDialog → worktrees.ts newWorktree, actions.ts createAgent,
// Sessions' new terminal): a new worktree on a branch named from the task,
// or a checkout the project has; then an agent with the harness, model and
// effort picked for it, else the ones Settings › Agents has, or a terminal. Pure parts here, so the
// tests check the names and the requests it builds; startTask.ts runs them.
import type { AgentKind, Worktree } from "@shared/nebula/types";
import { createAgentFields } from "@shared/nebula/launch";
import { defaultKind, enabledKinds } from "@shared/nebula/harnesses";
import { launchFor, type Picked } from "@shared/nebula/startModel";
import { freeName, suggestBranch } from "@shared/nebula/branches";
import { withCloseLine } from "@shared/nebula/closeLine";

type Settings = Record<string, unknown>;

export { defaultKind };

/** `agent-1`, `agent-2`…: the first name no thread in the checkout has. */
export function agentName(taken: string[]): string {
  for (let n = 1; ; n++) if (!taken.includes(`agent-${n}`)) return `agent-${n}`;
}

/** The harnesses to offer: the default first, then the others Settings ›
 *  Agents has on. */
export function kindsOffered(settings: Settings): AgentKind[] {
  const first = defaultKind(settings);
  return [first, ...enabledKinds(settings).filter((k) => k !== first)];
}

/** The checkouts to offer, the main one first. */
export const checkouts = (worktrees: Worktree[], project: string) =>
  worktrees.filter((w) => w.project_id === project).sort((a, b) => Number(b.is_main) - Number(a.is_main) || a.sort_order - b.sort_order);

/** What a new worktree's branch is called when the task says nothing. */
export const FALLBACK_BRANCH = "task";

/** The branch a new worktree asks for: what was typed, else one made from
 *  the task ("Automatic" while nothing is typed), else the fallback. */
export function wantedBranch(task: string, typed: string): string {
  return typed.trim() || suggestBranch(task) || FALLBACK_BRANCH;
}

/** `want`, or `want-2`… when the project already has that branch: as a
 *  worktree's (the daemon's rows) or as a local branch (`local_branches`). */
export function freeBranch(want: string, worktrees: Worktree[], project: string, local: string[]): string {
  const taken = new Set([...worktrees.filter((w) => w.project_id === project).map((w) => w.branch), ...local]);
  return freeName(want, taken);
}

/** The base a new worktree starts from: the one picked, else Settings'
 *  `worktree_base_branch`, else null (the daemon's: the default branch). */
export function baseFor(settings: Settings, picked: string | null): string | null {
  if (picked) return picked;
  const b = settings.worktree_base_branch;
  return typeof b === "string" && b ? b : null;
}

/** The body of the CreateWorktree request (newWorktree's). */
export const createWorktreeBody = (o: { project: string; branch: string; base: string | null }) => ({
  project: o.project,
  branch: o.branch,
  base: o.base,
});

/** The body of the CreateTerminal request (the desktop's New terminal). */
export const createTerminalBody = (worktree: string) => ({ worktree, name: null });

/** The body of the CreateAgent request. */
export function createAgentBody(o: { worktree: string; kind: AgentKind; settings: Settings; prompt: string; taken: string[]; /** For this thread only. */ picked?: Picked }) {
  const fields = createAgentFields(o.kind, launchFor(o.kind, o.settings, null, o.picked));
  return {
    worktree: o.worktree,
    name: agentName(o.taken),
    kind: o.kind,
    custom_harness: null,
    model: fields.model,
    effort: fields.effort,
    auto_title: true,
    cloud_prompt: null,
    starting_prompt: withCloseLine(o.prompt.trim(), o.kind) || null,
    issue_url: null,
  };
}
