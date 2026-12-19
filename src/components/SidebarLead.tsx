// The sidebar's lead marks and its link dot (moved out of Sidebar.tsx, which
// is at its line limit): a project's lead face after its name, the top
// lead's "All projects" row, and whether the daemon is connected.
import { useMemo } from "react";
import { useAppState } from "../nebula/store";
import { openLeadChat, useLeadCalls, useLeads } from "../nebula/leadCalls";
import { leadsUnder, petLabel, QUIET, type Call, type LeadEntry } from "../nebula/leadChat";
import { LeadAvatar } from "./LeadAvatar";
import { ChatRow } from "./ProjectChat";

/** A project's running leads, after its name, one per machine it has a
 *  lead on (S44 twins): each its face (S30), which hops with a count when
 *  the lead has something for you, and a click opens its chat (S29). Inside
 *  the row's button, so they're spans; the pets in the project's header
 *  reach them by keyboard. */
export function LeadMark({ projectId }: { projectId: string }) {
  const leads = useLeads();
  const mine = useMemo(() => leadsUnder(leads, projectId), [leads, projectId]);
  const calls = useLeadCalls(mine);
  return (
    <>
      {mine.map((lead) => {
        const call = calls[lead.agentId] ?? QUIET;
        return (
          <span
            key={lead.agentId}
            className={`lead-pet${call.calling && !call.seen ? " is-calling" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              openLeadChat(lead.agentId);
            }}
            title={`${leadTitle(lead, call)}\nClick to open its desk.`}
            aria-label={leadTitle(lead, call)}
            role="img"
          >
            <LeadAvatar pet={lead.pet} size={20} />
            {call.calling && <span className="lead-badge">{call.count}</span>}
            {lead.where && <small className="lead-where">{lead.machine ?? "Mac"}</small>}
          </span>
        );
      })}
    </>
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
