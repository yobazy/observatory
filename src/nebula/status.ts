import { withoutAddedLine } from "./addedLines.ts";
import { getState } from "./store.ts";
import { oneLine, pickLive, shown, type Reason } from "./programStatus.ts";
import { KIND_LABEL } from "./harnesses.ts";
import type { Agent, AgentStatus } from "./types";

export { KIND_LABEL, settingsStem } from "./harnesses.ts";

export const STATUS_LABEL: Record<AgentStatus, string> = {
  needs_feedback: "Needs you",
  running: "Working",
  finished: "Done",
  fresh: "Not started",
  terminated: "Stopped with an error",
  disconnected: "Offline",
};

/** Why the agent shows as it does beyond its status (programStatus.ts): an
 *  override's reason, or what its CLI last reported when that agrees. */
export function statusReason(a: Agent, now = Date.now()): Reason | null {
  const s = getState();
  const o = s.overrides[a.id];
  if (o && o.status === a.status && o.reason) return o.reason;
  // Still running, only labelled: nothing new from it for 30 minutes.
  if (a.status === "running" && s.quiet[a.id] !== undefined) return "quiet";
  const l = s.live[a.id];
  return shown(a, pickLive(l?.hook, l?.osc), now).reason;
}

/** The one line the agent's CLI last gave about what it's doing, when it
 *  speaks for the status shown. */
export function statusLine(a: Agent, now = Date.now()): string | null {
  const l = getState().live[a.id];
  const msg = shown(a, pickLive(l?.hook, l?.osc), now).msg;
  return msg ? oneLine(msg) : null;
}

/** What it needs, after "Needs you". */
const NEEDS = { permission: "permission", question: "an answer", auth: "sign-in" };

/** The status alone in words. What's shown for a thread is threadLabel
 *  (standingNow.ts), which knows of open questions and usage limits. */
export function statusLabel(a: Agent): string {
  const r = statusReason(a);
  if (r === "quiet") return "Quiet 30m+";
  if (r === "interrupted") return "Interrupted";
  if (r === "error") return "Ended with an error";
  return r ? `${STATUS_LABEL[a.status]}: ${NEEDS[r]}` : STATUS_LABEL[a.status];
}

export function agentSpec(a: Agent): string {
  const harness = a.custom_harness ?? KIND_LABEL[a.kind];
  return [harness, a.model, a.effort].filter(Boolean).join(", ");
}

export function harnessLabel(a: Agent): string {
  return a.custom_harness ?? KIND_LABEL[a.kind];
}

/** The harness most open tasks use: the one not worth naming on every row.
 *  Worked out once per change to the threads (the store replaces the record
 *  on each), not once per row; archived threads don't count, and a tie goes
 *  to the name first in the alphabet, so it doesn't flicker. */
const usual = new WeakMap<object, string | null>();
export function usualHarness(agents: Record<string, Agent>): string | null {
  if (usual.has(agents)) return usual.get(agents)!;
  const counts = new Map<string, number>();
  for (const a of Object.values(agents)) if (!a.archived) counts.set(harnessLabel(a), (counts.get(harnessLabel(a)) ?? 0) + 1);
  const best = [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? null;
  usual.set(agents, best);
  return best;
}

export function lastPrompt(a: Agent): string | null {
  return a.recent_prompts.length ? withoutAddedLine(a.recent_prompts[a.recent_prompts.length - 1].text) : null;
}

export { relativeTime } from "./age.ts";

/** The first free `agent-N` in a worktree: what a thread started with no
 *  words is called until it titles itself (`nebula rename`). */
export function defaultAgentName(taken: string[]): string {
  for (let n = 1; ; n++) {
    const name = `agent-${n}`;
    if (!taken.includes(name)) return name;
  }
}
