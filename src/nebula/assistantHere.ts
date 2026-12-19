// The assistant as the desktop finds it now (S158): assistant.ts's rules on
// the app's state.
import { desktopAssistant } from "./assistant.ts";
import { getState, type State } from "./store";

export const ASSISTANT_NAME = "Assistant";

type From = Pick<State, "agents" | "worktrees" | "projects" | "machineOf" | "hubs" | "prefs">;

let last: { from: unknown[]; got: ReturnType<typeof desktopAssistant> } | null = null;

/** The assistant's thread and its machine (null: this one), or null when
 *  there's none to reach. Worked out again only when what it reads changes. */
export function assistantNow(s: From = getState()) {
  const from = [s.agents, s.worktrees, s.projects, s.machineOf, s.hubs, s.prefs.assistantHome, s.prefs.assistantOn];
  if (!last || last.from.some((x, i) => x !== from[i])) {
    last = { from, got: desktopAssistant(s, { on: s.prefs.assistantOn, home: s.prefs.assistantHome, up: (m) => s.hubs[m]?.state === "connected" }) };
  }
  return last.got;
}
