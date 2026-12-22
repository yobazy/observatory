// The assistant as the desktop finds it now (S158): assistant.ts's rules on
// the app's state.
import { assistantPlace, type AssistantPlace } from "./assistant.ts";
import { machineList } from "./machines.ts";
import { getState, type State } from "./store";

export const ASSISTANT_NAME = "Assistant";

type From = Pick<State, "agents" | "worktrees" | "projects" | "machineOf" | "hubs" | "prefs">;

let last: { from: unknown[]; got: AssistantPlace } | null = null;

/** Where it is. Worked out again only when what it reads changes. */
export function assistantWhere(s: From = getState()): AssistantPlace {
  const { assistantHome: home, assistantOn: on } = s.prefs;
  const from = [s.agents, s.worktrees, s.projects, s.machineOf, s.hubs, home, on, s.prefs.machineList, s.prefs.machines];
  if (!last || last.from.some((x, i) => x !== from[i])) {
    last = { from, got: assistantPlace(s, { on, home, up: (m) => s.hubs[m]?.state === "connected", machines: machineList(s.prefs).map((p) => p.name) }) };
  }
  return last.got;
}

/** The assistant's thread and its machine (null: this one), or null when
 *  there's none to reach. */
export function assistantNow(s: From = getState()) {
  const p = assistantWhere(s);
  return p.state === "on" ? p : null;
}
