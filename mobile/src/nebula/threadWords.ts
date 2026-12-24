// What a thread's foot says while your message is on its way: its status is
// still the last turn's until the machine hears, so "Done" and "Reply…"
// would be about a turn that's over. Pure, so its tests run under Node.
import type { AgentStatus } from "@shared/nebula/types";
import type { Phase } from "@shared/nebula/arrival";
import { statusWord } from "./home";

/** Whether your last message is still to be taken up. `out`: the states of
 *  what's been sent from here and isn't in the log yet, the newest last. */
export function onItsWay(status: AgentStatus, phase: Phase, out: readonly { state: string }[]): boolean {
  if (status !== "finished" && status !== "fresh") return false;
  const last = out[out.length - 1];
  if (last) return last.state !== "failed";
  return phase === "sending" || phase === "seen";
}

/** The status at the foot, or null while your message says more. */
export const restWord = (status: AgentStatus, going: boolean): string | null => (going ? null : statusWord(status));

/** The reply box's hint: a message typed while one is on its way follows it. */
export const replyHint = (archived: boolean, busy: boolean) => (archived ? "Archived" : busy ? "Queue a follow-up…" : "Reply…");
