// A request that never left this Mac: its machine was already known to be out
// of reach (hubs.ts), so nothing there can have come of it and asking again is
// safe. One whose connection drops while it's out isn't: it may have been done.
import type { BatchTask, Outcome } from "./batch.ts";

const AWAY = "is unreachable, so this can't reach it. Retry once it's back.";

/** What a request to a machine out of reach is refused with. */
export const refusedAway = (machine: string) => `${machine} ${AWAY}`;

export const neverSent = (e: unknown) => (e instanceof Error ? e.message : String(e)).endsWith(AWAY);

/** What becomes of a task whose start threw. One whose machine went away
 *  before its thread was asked for waits in line for it (launchRoom.ts). Not a
 *  follow-up: its message may be half typed. */
export function afterThrow(t: Pick<BatchTask, "mode">, e: unknown): Outcome {
  if (neverSent(e) && t.mode !== "existing_chat") return { state: "pending", note: "its machine can't be reached. It starts when it's back" };
  return { state: "failed", note: e instanceof Error ? e.message : String(e) };
}
