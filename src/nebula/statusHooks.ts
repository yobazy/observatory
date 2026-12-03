// Observatory's own Claude Code hooks (status_hooks.rs): StopFailure,
// PostToolUseFailure, Elicitation, ElicitationResult and SessionEnd. This is
// the pure part: reading an event line, what it says about the thread's
// status, which session ends count as the CLI exiting, and the failed tool
// calls as steps for the "same error 3 times" check (stuck.ts). Kept free of
// the app so its tests run under plain Node.
import type { ProgramReport } from "./programStatus.ts";

export type HookEventName = "StopFailure" | "PostToolUseFailure" | "Elicitation" | "ElicitationResult" | "SessionEnd";
const NAMES: HookEventName[] = ["StopFailure", "PostToolUseFailure", "Elicitation", "ElicitationResult", "SessionEnd"];

export interface HookEvent {
  at: number;
  agent: string;
  event: HookEventName;
  error?: string;
  tool?: string;
  message?: string;
  server?: string;
  reason?: string;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** One line of the hook log, or null when it isn't one the app reads. */
export function parseHookEvent(v: unknown): HookEvent | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const event = o.event as HookEventName;
  if (!NAMES.includes(event) || typeof o.at !== "number" || !str(o.agent)) return null;
  const out: HookEvent = { at: o.at, agent: str(o.agent)!, event };
  for (const k of ["error", "tool", "message", "server", "reason"] as const) {
    const s = str(o[k]);
    if (s) out[k] = s;
  }
  return out;
}

/** The words for a StopFailure's error code. */
const ERRORS: Record<string, string> = {
  rate_limit: "hit a rate limit",
  overloaded: "the model is overloaded",
  authentication_failed: "needs sign-in",
  invalid_request: "the request was refused",
  server_error: "the API had an error",
};

/** What the event says about the thread's status, or null when nothing. */
export function reportOf(e: HookEvent): ProgramReport | null {
  switch (e.event) {
    case "StopFailure": {
      if (e.error === "authentication_failed") return { state: "blocked", kind: "auth", msg: "Sign in again to go on" };
      const why = (e.error && ERRORS[e.error]) ?? e.error?.replace(/_/g, " ") ?? "the turn failed";
      return { state: "error", msg: `Stopped: ${why}` };
    }
    case "Elicitation":
      return {
        state: "blocked",
        kind: "question",
        msg: e.message ?? `${e.server ?? "An MCP server"} is asking for input`,
      };
    case "ElicitationResult":
      return { state: "working" };
    default:
      return null;
  }
}

/** Session ends that mean the CLI itself exited; `/clear` and `/resume`
 *  start a new session in the same CLI, so they don't count. */
const EXITS = new Set(["prompt_input_exit", "logout", "other", "bypass_permissions_disabled"]);

export function isExit(e: HookEvent): boolean {
  return e.event === "SessionEnd" && EXITS.has(e.reason ?? "other");
}

/** A failed tool call, as stuck.ts reads a turn's steps. */
export interface FailStep {
  tool: string;
  target: string;
  error: string;
  ok: false;
  at: number;
}

export function failStep(e: HookEvent): FailStep | null {
  if (e.event !== "PostToolUseFailure") return null;
  return { tool: e.tool ?? "Tool", target: "", error: e.error ?? "", ok: false, at: e.at };
}

/** The failures since a turn started, as a turn for errorFlag(): numbered
 *  by its start so a flag put down stays down for that turn. Null when
 *  there are none. */
export function hookTurn(fails: FailStep[], since: number): { number: number; steps: FailStep[] } | null {
  const steps = fails.filter((f) => f.at >= since);
  return steps.length ? { number: since, steps } : null;
}

/** How many failures to keep per thread. */
export const KEEP_FAILS = 20;
