// A click on a lead, wherever it's listed: opens its desk, or with ⇧ marks it
// active, as on a thread's row.
import { openLeadChat } from "../nebula/leadCalls";
import { activeClick } from "../nebula/organize";
import { getState } from "../nebula/store";

export function leadClick(e: { shiftKey: boolean; metaKey: boolean }, agentId: string) {
  const agent = getState().agents[agentId];
  if (!agent || !activeClick(e, agent)) openLeadChat(agentId);
}
