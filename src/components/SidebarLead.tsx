// The sidebar's lead marks and its link dot (moved out of Sidebar.tsx, which
// is at its line limit): a project's lead face after its name, the top
// lead's "All projects" row, and whether the daemon is connected.
import { useMemo } from "react";
import { useAppState } from "../nebula/store";
import { openLeadChat, useLeadCalls, useLeads } from "../nebula/leadCalls";
import { petLabel, QUIET, type Call, type LeadEntry } from "../nebula/leadChat";
import { LeadAvatar } from "./LeadAvatar";
import { ChatRow } from "./ProjectChat";

/** A project's running lead, after its name: its face (S30), which hops
 *  with a count when the lead has something for you, and a click opens
 *  the project's chat (S29). Inside the row's button, so it's a span; the
 *  pet in the project's header reaches it by keyboard. */
export function LeadMark({ projectId }: { projectId: string }) {
  const leads = useLeads();
  const lead = leads.find((l) => l.projectId === projectId);
  const mine = useMemo(() => (lead ? [lead] : []), [lead]);
  const calls = useLeadCalls(mine);
  if (!lead) return null;
  const call = calls[lead.agentId] ?? QUIET;
  return (
    <span
      className={`lead-pet${call.calling ? " is-calling" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        openLeadChat(lead.agentId);
      }}
      title={`${leadTitle(lead, call)}\nClick to chat with it.`}
      aria-label={leadTitle(lead, call)}
      role="img"
    >
      <LeadAvatar pet={lead.pet} size={20} />
      {call.calling && <span className="lead-badge">{call.count}</span>}
    </span>
  );
}

const leadTitle = (lead: LeadEntry, call: Call) =>
  `${lead.title}${lead.model ? ` (${lead.model})` : ""}: ${petLabel(lead.pet).toLowerCase()}. ${
    call.why === "ask" ? `It has ${call.count === 1 ? "a question" : `${call.count} questions`} for you.` : call.why === "unread" ? "It has an unread reply." : "Nothing new."
  }`;

/** The top lead's chat, "All projects", at the top of the projects list. */
export function TopLeadRow() {
  const top = useLeads().find((l) => l.projectId === null);
  return top ? <ChatRow lead={top} /> : null;
}

export function LinkDot() {
  const link = useAppState().link;
  const label =
    link.state === "connected"
      ? `Connected to daemon (pid ${link.daemonPid})`
      : link.state === "connecting"
        ? "Connecting to daemon"
        : "Daemon not connected";
  return <span className={`link-dot link-${link.state}`} title={label} aria-label={label} />;
}
