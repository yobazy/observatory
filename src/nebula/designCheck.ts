import type { Agent } from "./types";

export interface CheckTurn {
  brief: string;
  previous: number;
  item?: string;
}

// Agent status may still be "finished" while a queued item is being typed.
// A later unrelated turn isn't evidence about this particular submission.
export function checkTurn(turn: CheckTurn, agent: Agent | undefined, queued?: string) {
  if (!agent || agent.archived || agent.status === "terminated") return "Task unavailable";
  if (queued !== undefined) return queued === turn.brief ? "Waiting in queue" : "Queued brief was edited";
  const last = agent.recent_prompts.at(-1);
  if (!last || last.submitted_at <= turn.previous) return "Waiting for the submitted brief";
  // Mirror the daemon's prompt_history::condense, including Unicode
  // code points and its ellipsis. The brief starts with a draft ID.
  const text = Array.from(turn.brief.trim().replace(/\s+/gu, " "));
  const stored = text.length > 200 ? text.slice(0, 199).join("") + "…" : text.join("");
  if (last.text !== stored && last.text !== turn.brief) return "Latest prompt differs from this brief";
  if (agent.status === "needs_feedback") return "Agent needs feedback";
  if (agent.status !== "finished" || agent.status_changed_at < last.submitted_at) return "Waiting for agent to finish";
  return "ready";
}

// Produce a muted rendering of the result with changed pixels in pink.
export function difference(expected: Uint8ClampedArray, actual: Uint8ClampedArray) {
  let changed = 0;
  for (let i = 0; i < expected.length; i += 4) {
    const delta = Math.max(Math.abs(expected[i] - actual[i]), Math.abs(expected[i+1] - actual[i+1]),
      Math.abs(expected[i+2] - actual[i+2]), Math.abs(expected[i+3] - actual[i+3]));
    const gray = 32 + Math.round((actual[i] + actual[i+1] + actual[i+2]) / 7);
    actual[i] = delta ? 249 : gray;
    actual[i+1] = delta ? 46 : gray;
    actual[i+2] = delta ? 119 : gray;
    actual[i+3] = 255;
    if (delta) changed++;
  }
  return changed;
}
