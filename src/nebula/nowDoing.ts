// What a working thread is on, in a few words, for places that list threads
// without reading them (Fluid's desk). Kept free of the app so its tests run
// under plain Node.
import { doingLine, heldAtPrompt, liveStep, type Transcript } from "./transcript.ts";

/** "Editing sync.ts" while a step runs and "Thinking" between two, from the
 *  end of the thread's log. None without a log to go by. */
export function nowDoing(
  a: { status: string; status_changed_at: number },
  log: Pick<Transcript, "entries" | "turnEndedAt"> | null,
): string | null {
  if (!log?.entries.length) return null;
  if (heldAtPrompt(a, log.turnEndedAt)) return "Waiting on subagents";
  const step = liveStep(log.entries, false);
  return step ? doingLine(step) : "Thinking";
}
