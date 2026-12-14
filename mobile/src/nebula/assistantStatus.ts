// What a machine's serve says of the assistant (S97, `assistant_status`),
// read with its prefs on each fresh world (conns.ts). Apart from
// assistant.ts so the connections don't import its hooks.

/** What a serve says of the assistant. */
export interface AssistantStatus {
  /** Its prefs turn it on here. */
  on: boolean;
  /** This serve keeps it now. */
  kept: boolean;
  agentId: string | null;
  /** Why it isn't running, in a line. */
  why: string | null;
}

/** `assistant_status`'s answer, or null (an older serve). */
export function readAssistantStatus(x: unknown): AssistantStatus | null {
  const s = x as Partial<Record<keyof AssistantStatus, unknown>> | null;
  if (!s || typeof s.on !== "boolean") return null;
  return { on: s.on, kept: s.kept === true, agentId: typeof s.agentId === "string" ? s.agentId : null, why: typeof s.why === "string" ? s.why : null };
}
