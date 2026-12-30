// Who leads a workspace (workspaceLead.ts): a new thread, one it has, or none.
import { useState } from "react";
import { leadIds } from "../nebula/lead";
import { allCards } from "../nebula/cards";
import { canLead } from "../nebula/leadModel";
import { threadLabel, useStandings } from "../nebula/standingNow";
import { flash, getState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { leadOf, ledBy } from "../nebula/workspaceLead";
import { startWorkspaceLead } from "../nebula/workspaceLeadStart";
import type { Workspace } from "../nebula/workspaces";
import { changeWorkspaces, onceHere } from "../nebula/workspaceStore";
import { openFluidThread } from "./FluidBoard";
import { Form } from "./WorkspaceDialogs";

const NEW = "new", NONE = "none";

export function LeadPick({ ws }: { ws: Workspace }) {
  const state = useAppState();
  useStandings();
  const lead = leadOf(state, ws);
  const [pick, setPick] = useState(lead?.id ?? NEW);
  const projects = leadIds(allCards(), state.prefs.topLead);
  const threads = ws.threads.map((t) => state.agents[t]).filter((a): a is Agent => !!a && !a.archived && canLead(a.kind) && !projects.has(a.id));
  const save = (thread: string | null) => changeWorkspaces((list) => ledBy(list, ws.id, thread, Date.now()));
  const submit = async () => {
    if (pick === NONE) return save(null);
    if (pick !== NEW) {
      const a = state.agents[pick];
      if (!a || !(await save(pick))) return false;
      openFluidThread(a);
      return true;
    }
    try {
      const id = await startWorkspaceLead(ws.id, lead?.id);
      onceHere(id, () => openFluidThread(getState().agents[id]));
      return true;
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e), 8000);
      return false;
    }
  };
  const row = (value: string, name: string, says: string) => (
    <label key={value} className="ws-pick">
      <input type="radio" name="ws-lead" value={value} checked={pick === value} onChange={() => setPick(value)} />
      <span className="ws-pick-name">{name}</span>
      <small>{says}</small>
    </label>
  );
  return (
    <Form title={lead ? `Lead of ${ws.name}` : `Start a lead for ${ws.name}`} submit={pick === NEW ? "Start lead" : "Save"} ready={pick !== (lead?.id ?? NONE)} onSubmit={submit}>
      <p className="dialog-note">One thread to talk to about the whole workspace. It knows the plan and can read the other threads. It messages them or changes something only when you ask. In Fluid, the workspace opens on it.</p>
      <fieldset className="ws-picks">
        <legend>Lead</legend>
        <div className="ws-picks-list">
          {row(NEW, "A new thread", "Reads the others, then reports")}
          {threads.map((a) => row(a.id, a.name, a === lead ? "Leads it now" : threadLabel(a)))}
          {lead && row(NONE, "No lead", "Its thread stays")}
        </div>
      </fieldset>
    </Form>
  );
}
