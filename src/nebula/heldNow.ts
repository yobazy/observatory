// Why a task's agent step waits on you (sharedTasks.ts), from the app's state:
// its thread as it is now, on whichever machine that is.
import { allLanded } from "./landed";
import { offline } from "./remote";
import { current, heldUp, type SharedTask } from "./sharedTasks";
import type { State } from "./store";

export function heldNow(s: State, t: SharedTask): string | null {
  const thread = t.steps[current(t)]?.thread;
  const machine = thread ? s.machineOf[thread] : undefined;
  const reached = machine ? !offline(s.hubs, machine) : s.link.state === "connected";
  return heldUp(t, thread ? s.agents[thread] : null, Date.now(), { landed: allLanded(s), reached });
}

/** The agents whose threads are read for reports. */
export const reports = (kind: string) => kind === "claude" || kind === "codex";
