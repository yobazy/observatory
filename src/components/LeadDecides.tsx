// "Let the lead decide deletes" under Reviewer approves on a project's page
// (S149): the project's lead, on the machine the project is on, answers for
// you when a thread wants to delete or reset the project's own files. Off
// until you turn it on, and tied to that one lead's thread.
import type { ProjectCard } from "../nebula/cards";
import { useLeads } from "../nebula/leadCalls";
import { leadDecidesOn } from "../nebula/machineLevel";
import { setLeadDecides } from "../nebula/machineLevelRunner";
import type { Project } from "../nebula/types";
import { Switch } from "./SettingsKit";

export function LeadDecides({ card, project }: { card: ProjectCard; project: Project }) {
  const leads = useLeads().filter((l) => l.projectId === project.id);
  // The card's own lead, else the one found on its machine.
  const lead = leads.find((l) => l.agentId === card.leadDecides) ?? leads.find((l) => !l.found) ?? leads[0];
  const on = leadDecidesOn(card, lead?.agentId);
  const stale = !on && !!card.leadDecides;
  const note = !lead
    ? stale
      ? "The lead that decided is gone, so you're asked. Start a lead below, then turn this on for it."
      : "Start a lead for this project first, below."
    : stale
      ? "It was on for another lead that's gone. Turn it on again for this one."
      : `The ${lead.title} answers when a thread wants to delete the project's own files, reset or clean its git state, or drop its local data. You're still asked about keys, sudo, pushes and anything outside the project, and whenever the lead is unsure, busy or takes over 45 s.`;
  return (
    <div className="lead-decides">
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-lead-decides">
          Let the lead decide deletes
        </label>
        <span className="setting-hint" id="proj-lead-decides-note">
          {note}
        </span>
      </div>
      {(lead || card.leadDecides) && (
        <Switch
          id="proj-lead-decides"
          describedBy="proj-lead-decides-note"
          on={on}
          onChange={(v) => void setLeadDecides(project, v ? lead?.agentId : undefined, card)}
        />
      )}
    </div>
  );
}
