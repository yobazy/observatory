import { getState } from "./store.ts";
import { oneLine, pickLive, reasonText, shown, type Reason } from "./programStatus.ts";
import type { Agent, AgentKind, AgentStatus } from "./types";

export const STATUS_LABEL: Record<AgentStatus, string> = {
  needs_feedback: "Waiting on you",
  running: "Working",
  finished: "Done",
  fresh: "Not started",
  terminated: "Stopped with an error",
  disconnected: "Disconnected",
};

/** Whether the agent is held at a usage limit its CLI reported but the
 *  daemon missed (limits.ts). */
export function atUsageLimit(a: Agent): boolean {
  return a.status === "needs_feedback" && !!getState().limits[a.id];
}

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

export function statusLabel(a: Agent): string {
  if (atUsageLimit(a)) return "Hit usage limit";
  const r = statusReason(a);
  if (r === "quiet") return "Quiet 30m+";
  if (r === "interrupted") return "Interrupted";
  if (r === "error") return "Ended with an error";
  return r ? `${STATUS_LABEL[a.status]}: ${reasonText(r)}` : STATUS_LABEL[a.status];
}

export const KIND_LABEL: Record<AgentKind, string> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  pi: "Pi",
  muse: "Muse",
  grok: "Grok",
  open_code: "OpenCode",
  custom: "Custom",
};

/** The settings-key stem nebula uses for a harness (`claude_model`, …). */
export function settingsStem(kind: AgentKind): string {
  return kind === "open_code" ? "opencode" : kind;
}

export function agentSpec(a: Agent): string {
  const harness = a.custom_harness ?? KIND_LABEL[a.kind];
  return [harness, a.model, a.effort].filter(Boolean).join(", ");
}

export function harnessLabel(a: Agent): string {
  return a.custom_harness ?? KIND_LABEL[a.kind];
}

/** The harness most tasks use: the one not worth naming on every row. */
export function usualHarness(agents: Agent[]): string | null {
  const counts = new Map<string, number>();
  for (const a of agents) counts.set(harnessLabel(a), (counts.get(harnessLabel(a)) ?? 0) + 1);
  let best: string | null = null;
  for (const [h, n] of counts) if (best === null || n > counts.get(best)!) best = h;
  return best;
}

export function lastPrompt(a: Agent): string | null {
  return a.recent_prompts.length ? a.recent_prompts[a.recent_prompts.length - 1].text : null;
}

export function relativeTime(ms: number, now = Date.now()): string {
  if (!ms) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d` : `${Math.round(d / 30)}mo`;
}

/** The first free `agent-N` in a worktree: the default name that makes the
 *  daemon let the agent title itself (`nebula rename`). */
export function defaultAgentName(taken: string[]): string {
  for (let n = 1; ; n++) {
    const name = `agent-${n}`;
    if (!taken.includes(name)) return name;
  }
}
