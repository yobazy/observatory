import { settingsThere } from "./harnesses";
import { invokeOn } from "./hubs";
import { machineOf } from "./remote";
import { getState } from "./store";

/** The settings a task in `worktree` starts with: an agent that's on only on
 *  its machine takes that machine's model and effort, as in New task. */
export async function settingsFor(worktree: string, here: Record<string, unknown>) {
  const machine = machineOf(getState(), worktree);
  if (!machine) return here;
  const there = await invokeOn<Record<string, unknown>>(machine, "read_settings").catch(() => null);
  return { ...settingsThere(here, there), harnesses: there?.harnesses };
}
