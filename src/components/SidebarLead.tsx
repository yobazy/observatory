// The sidebar's lead marks and its link dot (moved out of Sidebar.tsx, which
// is at its line limit): a project's lead face after its name, the top
// lead's "All projects" row, and whether the daemon is connected.
import { useMemo } from "react";
import { openSettings, useAppState } from "../nebula/store";
import { useAssistantLead, useLeadCalls, useLeads } from "../nebula/leadCalls";
import { ASSISTANT_PET, leadsUnder, petLabel, petOf, QUIET, type Call, type LeadEntry } from "../nebula/leadChat";
import { ASSISTANT_NAME, assistantWhere } from "../nebula/assistantHere";
import { STARTS_HERE_SHORT } from "../nebula/assistantStatus";
import { isConnecting, notHere } from "../nebula/reach";
import { LeadAvatar, tintVars } from "./LeadAvatar";
import { leadClick } from "./leadClick";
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
              leadClick(e, lead.agentId);
            }}
            title={`${leadTitle(lead, call)}\nClick to open its desk, ⇧-click to mark it active.`}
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

/** The chats at the top of the projects list: the top lead's, "All
 *  projects", and the assistant's. A top lead that stopped says so. */
export function TopLeadRow() {
  const top = useLeads().find((l) => l.projectId === null);
  const assistant = useAssistantLead();
  const { prefs, loaded } = useAppState();
  return (
    <div className="chat-rows">
      {top ? (
        <ChatRow lead={top} />
      ) : loaded && prefs.topLead ? (
        <button type="button" className="chat-row is-top is-down" style={tintVars(petOf(prefs.topLead, null))} onClick={() => openSettings({ tab: "Leads", row: "top-lead" })}>
          <LeadAvatar pet={petOf(prefs.topLead, null)} size={32} />
          <span className="chat-row-txt">
            <span className="chat-row-name">All projects</span>
            <span className="chat-row-sub">The top lead stopped. Start it again</span>
          </span>
        </button>
      ) : null}
      {assistant ? <ChatRow lead={assistant} /> : loaded && <AssistantAway />}
    </div>
  );
}

/** The assistant's row while it's on but has no chat to open: starting, or on
 *  a machine that hasn't been reached since the app opened. */
function AssistantAway() {
  const state = useAppState();
  const at = assistantWhere(state);
  const { assistantOn, assistantHome } = state.prefs;
  if (at.state !== "away" && !(at.state === "none" && (assistantOn || assistantHome))) return null;
  return (
    <button type="button" className={`chat-row is-top${at.state === "away" && !isConnecting(state.hubs[at.machine]) ? " is-down" : ""}`} style={tintVars(ASSISTANT_PET)} onClick={() => openSettings({ tab: "Assistant", row: "assistant-home" })}>
      <LeadAvatar pet={ASSISTANT_PET} size={32} />
      <span className="chat-row-txt">
        <span className="chat-row-name">{ASSISTANT_NAME}</span>
        <span className="chat-row-sub">{at.state === "away" ? notHere(at.machine, state.hubs[at.machine]) : assistantOn ? STARTS_HERE_SHORT : `Starting${at.machine ? ` on ${at.machine}` : ""}`}</span>
      </span>
    </button>
  );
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
