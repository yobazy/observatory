// Which machine a lead runs on (S44 twins): a project cloned on this Mac and
// on pc can have a lead on each, both listed under the one project. Each
// face says where it runs, and a lead's chat names its machine and links to
// the project's other leads.
import { openLeadChat, useLeads } from "../nebula/leadCalls";
import { leadsUnder, type LeadEntry } from "../nebula/leadChat";
import { LeadPetButton } from "./ProjectChat";

/** A lead's face with where it runs under it, when that tells it apart. */
export function LeadPetWhere({ lead }: { lead: LeadEntry }) {
  if (!lead.where) return <LeadPetButton lead={lead} />;
  return (
    <span className="lead-where-pet">
      <LeadPetButton lead={lead} />
      <small className="lead-where" aria-hidden>
        {lead.where}
      </small>
    </span>
  );
}

/** A project's leads, every machine's, in its header (S29): none, one, or
 *  one per machine it has a lead on. */
export function ProjectLeadPets({ projectId }: { projectId: string }) {
  const leads = leadsUnder(useLeads(), projectId);
  return (
    <>
      {leads.map((l) => (
        <LeadPetWhere key={l.agentId} lead={l} />
      ))}
    </>
  );
}

/** The chat's "Lead" label: where it runs, then the project's other leads
 *  as links to their chats. */
export function LeadWhere({ lead }: { lead: LeadEntry }) {
  const leads = useLeads();
  if (lead.assistant) return <b>{lead.where ? `Lives on ${lead.where}` : "Lives here"}</b>;
  if (lead.projectId === null) return <b>Top lead</b>;
  const others = lead.listedAs ? leadsUnder(leads, lead.listedAs).filter((l) => l.agentId !== lead.agentId) : [];
  return (
    <>
      <b>{lead.where ? `Lead on ${lead.where}` : "Lead"}</b>
      {lead.found && <span title="Started by that machine's app: its level and settings are there"> · not started here</span>}
      {others.map((o) => (
        <span key={o.agentId}>
          {" · "}
          <button type="button" className="link-btn chat-raw" onClick={() => openLeadChat(o.agentId)} title={`Open the chat with ${o.title}`}>
            {o.where ? `Lead on ${o.where}` : "Other lead"}
          </button>
        </span>
      ))}
    </>
  );
}
