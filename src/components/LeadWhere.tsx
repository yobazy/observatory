// Which machine a lead runs on (S44 twins): a project cloned on this Mac and
// on pc can have a lead on each, both listed under the one project. Each
// face says where it runs.
import { useLeads } from "../nebula/leadCalls";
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
