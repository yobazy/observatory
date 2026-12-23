// What a machine's serve says of the assistant (S97, `assistant_status`), and
// what turning it on or off writes to each machine's prefs. The phone reads it
// on each fresh world (conns.ts), the desktop in Settings › Assistant.

import type { AgentStatus } from "./types";

/** What a serve says of the assistant. */
export interface AssistantStatus {
  /** Its prefs turn it on here. */
  on: boolean;
  /** This serve keeps it now. */
  kept: boolean;
  agentId: string | null;
  /** Why it isn't running, in a line. */
  why: string | null;
  /** The machine its prefs say the assistant lives on (`assistantHome`, S98). */
  home: string | null;
}

/** `assistant_status`'s answer, or null (an older serve). */
export function readAssistantStatus(x: unknown): AssistantStatus | null {
  const s = x as Partial<Record<keyof AssistantStatus, unknown>> | null;
  if (!s || typeof s.on !== "boolean") return null;
  return {
    on: s.on,
    kept: s.kept === true,
    agentId: typeof s.agentId === "string" ? s.agentId : null,
    why: typeof s.why === "string" ? s.why : null,
    home: typeof s.home === "string" ? s.home : null,
  };
}

/** What a machine's prefs say of the assistant: on here or not, and the
 *  machine it lives on (S98), so one that isn't it leaves its finished
 *  threads to the home's check-ins. Off everywhere names none. */
export function homeWrite(here: boolean, home: string | null): { prefs: Record<string, unknown>; removed: string[] } {
  return home ? { prefs: { assistantOn: here, assistantHome: home }, removed: [] } : { prefs: { assistantOn: here }, removed: ["assistantHome"] };
}

/** Why it isn't here yet when this Mac is its home. */
/** The same, short enough for its row. */
export const STARTS_HERE_SHORT = "Waits for this Mac's server";
export const STARTS_HERE = "It runs in this Mac's server, which is off. Turn it on in Machines";

/** How it's doing where it lives, in a line. `thread`: its thread's own
 *  status, as one can be listed and not running. */
export function assistantLine(o: { thread: AgentStatus | null; away: string | null; status: AssistantStatus | null | undefined }): { text: string; tone: "ok" | "wait" | "bad" } {
  if (o.away) return { text: `${o.away} can't be reached, so it can't answer`, tone: "bad" };
  if (o.thread === "terminated") return { text: o.status?.why ?? "Stopped", tone: "bad" };
  // Its session died mid-turn; a message wakes it.
  if (o.thread === "disconnected") return { text: "Cut off in the middle of an answer. Ask again to wake it", tone: "wait" };
  if (o.thread === "needs_feedback") return { text: "Waiting on a prompt from you, in its chat", tone: "wait" };
  if (o.thread) return { text: o.thread === "running" ? "Answering a question" : "Ready", tone: "ok" };
  return o.status?.why ? { text: o.status.why, tone: "bad" } : { text: "Starting", tone: "wait" };
}
