// One answer to a thread at a time from Decisions: leaving the page mid-send
// and coming back mustn't send twice.
const out = new Set<string>();

/** Marks `agent`'s answer as on its way; false when one already is. */
export function claimSend(agent: string): boolean {
  if (out.has(agent)) return false;
  out.add(agent);
  return true;
}
export const releaseSend = (agent: string) => void out.delete(agent);
