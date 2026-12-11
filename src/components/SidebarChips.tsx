// The chips under the project filter (Pinned, Recent, Active) and the
// threads you marked active: under their projects while Active is on, and as
// a lane of their own in By status.
import { useMemo, useState } from "react";
import { projectOfWorktree, threadAgents, useAppState } from "../nebula/store";
import { relativeTime, statusLabel } from "../nebula/status";
import type { Agent, Project } from "../nebula/types";
import { useVisits } from "../nebula/recent";
import { useSidebarPrefs } from "../nebula/sidebarLayout";
import { chipProjects, LIST_CHIPS, parseChip, RECENT_SHOWN, type ListChip } from "../nebula/listChips";
import { ProjectDot } from "./SidebarParts";
import { selectAgent } from "./selectAgent";
import { HubNotices, MachineChips, MachineTag } from "./MachineTag";

const NEEDS_KEY = "observatory.sidebar.needsOnly";
const CHIP_KEY = "observatory.sidebar.listChip";

/** A value remembered per Mac in localStorage. */
function useRemembered<T>(key: string, read: (raw: string | null) => T, write: (v: T) => string): [T, (v: T) => void] {
  const [v, setV] = useState(() => {
    try {
      return read(localStorage.getItem(key));
    } catch {
      return read(null);
    }
  });
  return [
    v,
    (next) => {
      setV(next);
      try {
        localStorage.setItem(key, write(next));
      } catch {
        // Remembering it is a nicety.
      }
    },
  ];
}

/** Whether the project list shows only what needs you. */
export function useNeedsOnly() {
  return useRemembered(NEEDS_KEY, (raw) => raw === "1", (on) => (on ? "1" : "0"));
}

/** The chip that's on, if any. */
export function useListChip() {
  return useRemembered<ListChip | null>(CHIP_KEY, parseChip, (c) => c ?? "");
}

/** Your active threads, newest mark first. */
function activeAgents(state: ReturnType<typeof useAppState>): Agent[] {
  const marks = state.prefs.activeThreads ?? {};
  return threadAgents(state)
    .filter((a) => !a.archived && marks[a.id] !== undefined)
    .sort((a, b) => marks[b.id] - marks[a.id]);
}

/** Each chip's projects, by chip; null while none is on. */
export function useChipProjects(projects: Project[], chip: ListChip | null) {
  const state = useAppState();
  const { pinned } = useSidebarPrefs();
  const visits = useVisits();
  return useMemo(() => {
    const active: Record<string, number> = {};
    for (const a of activeAgents(state)) {
      const p = projectOfWorktree(state, a.worktree_id);
      if (p) active[p.id] = (active[p.id] ?? 0) + 1;
    }
    const inputs = { pinned, visits, active, current: state.selectedProject ? state.projects[state.selectedProject] : undefined };
    const all = Object.fromEntries(LIST_CHIPS.map((c) => [c, chipProjects(c, projects, inputs)])) as Record<ListChip, Project[]>;
    return { all, shown: chip ? all[chip] : null, activeThreads: Object.values(active).reduce((n, k) => n + k, 0) };
  }, [state, pinned, visits, projects, chip]);
}

const LABEL: Record<ListChip, string> = { pinned: "Pinned", recent: "Recent", active: "Active" };
const TITLE: Record<ListChip, string> = {
  pinned: "Only the projects you pinned (the pin on a project's row, or its right-click menu)",
  recent: `The last ${RECENT_SHOWN} projects you were in, newest first`,
  active: "Projects with threads you marked active (⇧⌘A), and those threads under each",
};

/** The chips, then the machine filter and any lost machine's line (S44). */
export function ListChips(props: { chip: ListChip | null; onChip: (c: ListChip | null) => void; counts: Record<ListChip, number> }) {
  return (
    <>
      <OnlyChips {...props} />
      <MachineChips />
      <HubNotices />
    </>
  );
}

function OnlyChips({ chip, onChip, counts }: { chip: ListChip | null; onChip: (c: ListChip | null) => void; counts: Record<ListChip, number> }) {
  return (
    <div className="list-chips" role="group" aria-label="Show only">
      {LIST_CHIPS.map((c) => {
        const on = chip === c;
        return (
          <button
            key={c}
            className={`tag-chip list-chip is-${c}${on ? " is-on" : ""}`}
            aria-pressed={on}
            onClick={() => onChip(on ? null : c)}
            title={on ? "Show every project again" : TITLE[c]}
          >
            {LABEL[c]}
            {c !== "recent" && counts[c] > 0 && <span className="list-chip-count">{counts[c]}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** What an empty chip says, and how to fill it. */
export const CHIP_EMPTY: Record<ListChip, string> = {
  pinned: "No pinned projects. Pin one from its row's pin or its right-click menu.",
  recent: "No recent projects yet.",
  active: "No active threads. Mark one with ⇧⌘A, or Mark active in its menu.",
};

function ThreadRow({ agent, project }: { agent: Agent; project?: Project }) {
  const state = useAppState();
  const marked = state.prefs.activeThreads?.[agent.id];
  return (
    <li>
      <button className="side-row is-active-thread" onClick={() => selectAgent(agent)} title={`${agent.name}: ${statusLabel(agent)}.\nClick to open it.`}>
        <span className="side-row-name">
          {agent.name}
          <MachineTag id={agent.id} />
        </span>
        <span className="side-row-age" title={marked ? `Marked active ${relativeTime(marked)}` : undefined}>
          {relativeTime(agent.status_changed_at)}
        </span>
        <span className="side-row-sub">
          {project && <ProjectDot project={project} />}
          <span className="side-row-text">{project ? `${project.name} · ${statusLabel(agent)}` : statusLabel(agent)}</span>
        </span>
      </button>
    </li>
  );
}

/** Under a project while Active is on: its threads marked active. */
export function ActiveThreads({ projectId }: { projectId: string }) {
  const state = useAppState();
  const mine = activeAgents(state).filter((a) => projectOfWorktree(state, a.worktree_id)?.id === projectId);
  if (!mine.length) return null;
  return (
    <ul className="active-threads" aria-label="Active threads">
      {mine.map((a) => (
        <ThreadRow key={a.id} agent={a} />
      ))}
    </ul>
  );
}

/** By status: every thread you marked active, in every project. */
export function ActiveCard() {
  const state = useAppState();
  const active = activeAgents(state);
  if (!active.length) return null;
  return (
    <section className="side-card active" aria-label="Active threads">
      <h2 className="side-card-head" title="Threads you marked active (⇧⌘A), in every project, newest mark first. Click one to open it.">
        <span className="side-card-bar" aria-hidden />
        <span className="side-card-title">Active</span> <span className="side-card-count">{active.length}</span>
      </h2>
      <ul>
        {active.map((a) => (
          <ThreadRow key={a.id} agent={a} project={projectOfWorktree(state, a.worktree_id)} />
        ))}
      </ul>
    </section>
  );
}
