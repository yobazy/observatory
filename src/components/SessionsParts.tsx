// The task list's glyphs, its header's lead pet, plate and settings menu,
// and a branch band's cost, Compare link and Delete worktree button.
import { openSettings, projectAgents, setState, useAppState } from "../nebula/store";
import { relativeTime } from "../nebula/status";
import type { OpenMenu } from "./SessionRow";
import { careDefaultLabel } from "../nebula/care";
import { PERMISSION_LABELS, useCards } from "../nebula/cards";
import { levelOf } from "../nebula/leadLevel";
import { newThreadCare, permissionsOf } from "../nebula/threadCare";
import type { Agent, Project, Worktree } from "../nebula/types";
import { isDetached, worktreeName } from "../nebula/branches";
import { BandMore } from "./TopBand";
import { Plate } from "./Plate";
import { useLeads } from "../nebula/leadCalls";
import { LeadPetButton } from "./ProjectChat";
import { fanOutOf, openCompare } from "../nebula/fanout";
import { useSessionCosts } from "../nebula/budget";
import { money, sessionKey } from "../nebula/usage";

export function BranchGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M5 3.25a1.75 1.75 0 1 1-2.5 1.58v6.34a1.75 1.75 0 1 1 1.5 0V9.5c0-1.38 1.12-2.5 2.5-2.5h2A1.5 1.5 0 0 0 10 5.5v-.67a1.75 1.75 0 1 1 1.5 0v.67a3 3 0 0 1-3 3h-2A1 1 0 0 0 5.5 9.5v1.67A1.75 1.75 0 0 1 5 3.25Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** A bin: delete a worktree. */
/** A branch band's Delete worktree: with no task to right-click, its menu's
 *  is out of reach; and a checkout on no branch (a merged moment's) is done
 *  with, whatever threads are left in it. */
export function DeleteWorktreeButton({ worktree, empty, onDelete }: { worktree: Worktree; empty: boolean; onDelete: (w: Worktree) => void }) {
  if (worktree.is_main || !(empty || isDetached(worktree))) return null;
  return (
    <button className="icon-btn" title="Delete worktree" aria-label={`Delete worktree ${worktreeName(worktree)}`} onClick={() => onDelete(worktree)}>
      <TrashGlyph />
    </button>
  );
}

export function TrashGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <path d="M2.8 4.2h10.4M6.2 4V2.6h3.6V4M4.2 4.4l.7 9h6.2l.7-9M6.8 6.8v4.4M9.2 6.8v4.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ShellGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <path
        d="m3 4.5 3.5 3.5L3 11.5M8.5 12H13"
        stroke="currentColor"
        strokeWidth="1.5"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The project's lead (S29), as its pet in the header: a click opens the
 *  project's chat. A project without a running lead has none; its menu's
 *  Lead… starts one. */
export function ProjectLeadPet({ projectId }: { projectId: string }) {
  const lead = useLeads().find((l) => l.projectId === projectId);
  return lead ? <LeadPetButton lead={lead} /> : null;
}

/** The project's plate: moved by every prompt across its threads, and
 *  drifting while any of them runs. */
export function ProjectPlate({ projectId, seed }: { projectId: string; seed: string }) {
  const agents = projectAgents(useAppState(), projectId);
  return (
    <Plate
      className="sessions-plate"
      seed={seed}
      work={agents.reduce((n, a) => n + a.recent_prompts.length, 0)}
      tone="sand"
      size={20}
      drift={agents.some((a) => a.status === "running")}
    />
  );
}

/** The header's "…": the project's settings, and straight to the rows people
 *  look for most, each saying what it's set to now. */
export function ProjectHeadMenu({ project }: { project: Project }) {
  const state = useAppState();
  const cards = useCards();
  const perms = permissionsOf(state, project.id, cards);
  const care = newThreadCare(state, project.id, cards);
  const to = (row?: string) => () => openSettings({ tab: "Projects", row, project: project.id });
  const lead = cards[project.id]?.lead;
  return (
    <BandMore
      label={`${project.name} settings`}
      items={[
        { label: "Project settings…", run: to() },
        { label: `Permissions: ${PERMISSION_LABELS[perms.level]}…`, run: to("project-permissions"), separated: true },
        { label: `Care: ${careDefaultLabel(care.level)}…`, run: to("project-care") },
        { label: cards[project.id]?.reviewOff ? "Checks: off…" : "Checks…", run: to("project-checks") },
        { label: lead ? `Lead: level ${levelOf(lead)}…` : "Lead…", run: to("project-lead") },
      ]}
    />
  );
}

/** What this branch's tasks have cost (30 days), from local agent logs. */
export function BandCost({ worktreeId }: { worktreeId: string }) {
  const state = useAppState();
  const costs = useSessionCosts();
  let total = 0;
  for (const a of Object.values(state.agents)) {
    if (a.worktree_id === worktreeId && a.session_id) total += costs.get(sessionKey(a.kind, a.session_id)) ?? 0;
  }
  if (total < 0.01) return null;
  return (
    <span className="band-cost" title="Known estimated cost for this branch’s tasks over the last 30 days">
      {money(total)}
    </span>
  );
}

/** A fanned-out attempt links to the comparison of its group. */
export function CompareLink({ worktreeId }: { worktreeId: string }) {
  const state = useAppState();
  const group = fanOutOf(state, worktreeId);
  if (!group) return null;
  const n = group.worktrees.filter((id) => state.worktrees[id]).length;
  return (
    <button className="band-compare" onClick={() => openCompare(group.id)} title={`One of ${n} attempts at: ${group.prompt}`}>
      1 of {n} · Compare
    </button>
  );
}

/** Archived threads as a sheet of negatives, newest first: each one's last
 *  plate, so you can spot a thread again by the figure its work made. */
export function ContactSheet({ agents, selectedId, onMenu }: { agents: Agent[]; selectedId: string | null; onMenu: OpenMenu }) {
  const newest = [...agents].sort((a, b) => (b.archived_at || b.status_changed_at) - (a.archived_at || a.status_changed_at));
  return (
    <ul className="contact-sheet" aria-label="Archived threads">
      {newest.map((a) => (
        <li key={a.id}>
          <button
            data-agent={a.id}
            aria-current={a.id === selectedId ? "true" : undefined}
            onClick={() => setState({ selectedSession: { Agent: a.id } })}
            onContextMenu={(e) => onMenu(e, { Agent: a })}
            title={a.name}
          >
            <Plate seed={a.id} work={a.recent_prompts.length} tone="sand" size={56} still />
            <span className="sheet-name">{a.name}</span>
            <small>{relativeTime(a.archived_at || a.status_changed_at)}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

// The list's motion (ListMotion.tsx), for the threads column.
export { ListMotion } from "./ListMotion";
