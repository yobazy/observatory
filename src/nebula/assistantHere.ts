// The assistant as the desktop finds it now (S158): assistant.ts's rules on
// the app's state.
import { assistantPlace, type AssistantPlace } from "./assistant.ts";
import { machineList } from "./machines.ts";
import { getState, type State } from "./store";

export const ASSISTANT_NAME = "Assistant";

type From = Pick<State, "agents" | "worktrees" | "projects" | "machineOf" | "hubs" | "prefs">;

/** The machine it was last found on, by this app's name for it: the prefs may
 *  have another, or none, and with that machine away nothing else says. */
const FOUND_KEY = "observatory.assistant.foundOn";
let foundOn: string | null | undefined;
function foundBefore(): string | null {
  if (foundOn === undefined) {
    try {
      foundOn = localStorage.getItem(FOUND_KEY);
    } catch {
      foundOn = null;
    }
  }
  return foundOn;
}
function noteFound(machine: string) {
  if (foundBefore() === machine) return;
  foundOn = machine;
  try {
    localStorage.setItem(FOUND_KEY, machine);
  } catch {
    // Known while the app runs.
  }
}

let last: { from: unknown[]; got: AssistantPlace } | null = null;

/** Where it is. Worked out again only when what it reads changes. */
export function assistantWhere(s: From = getState()): AssistantPlace {
  const { assistantHome, assistantOn: on } = s.prefs;
  const from = [s.agents, s.worktrees, s.projects, s.machineOf, s.hubs, assistantHome, on, s.prefs.machineList, s.prefs.machines];
  if (!last || last.from.some((x, i) => x !== from[i])) {
    const machines = machineList(s.prefs).map((p) => p.name);
    const known = machines.some((m) => m.toLowerCase() === assistantHome?.toLowerCase());
    const before = foundBefore();
    const off = on === false && !assistantHome;
    const home = known || off || !before || !machines.includes(before) ? assistantHome : before;
    const got = assistantPlace(s, { on, home, up: (m) => s.hubs[m]?.state === "connected", machines });
    if (got.state === "on" && got.machine) noteFound(got.machine);
    last = { from, got };
  }
  return last.got;
}

/** The assistant's thread and its machine (null: this one), or null when
 *  there's none to reach. */
export function assistantNow(s: From = getState()) {
  const p = assistantWhere(s);
  return p.state === "on" ? p : null;
}
