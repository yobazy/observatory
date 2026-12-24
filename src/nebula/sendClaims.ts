// One answer to a thread at a time, whichever page it's sent from: Home's
// Decide and Decisions show the same questions, and leaving one mid-send for
// the other mustn't send twice.
const out = new Set<string>();

/** Marks `agent`'s answer as on its way; false when one already is. */
export function claimSend(agent: string): boolean {
  if (out.has(agent)) return false;
  out.add(agent);
  return true;
}
/** Nothing was typed: the thread can't take a message this moment, and the
 *  sender asked for it not to wait in the queue. Says why. */
export class NotNow extends Error {}
export const releaseSend = (agent: string) => void out.delete(agent);
