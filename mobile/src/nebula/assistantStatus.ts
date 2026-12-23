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
