// The tasks the assistant's replies say it started, found on its machine:
// for its chat (LeadTalk.tsx) and the desk beside it (TalkSide.tsx).
import { assistantTasks, type StartedTask } from "./assistant";
import type { State } from "./store";
import type { Entry } from "./transcript";

/** What it starts runs on its own machine, which may have a project of the
 *  same name as another. */
export function startedHere(s: Pick<State, "projects" | "worktrees" | "agents" | "machineOf" | "prs">, machine: string | null, said: readonly Entry[], now = Date.now()): StartedTask[] {
  const its = <T,>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([id]) => (s.machineOf[id] ?? null) === machine));
  return assistantTasks(said, { projects: its(s.projects), worktrees: its(s.worktrees), agents: its(s.agents) }, now, (id) => {
    const known = s.prs[id];
    return known?.kind === "found" ? known.pr : null;
  });
}
