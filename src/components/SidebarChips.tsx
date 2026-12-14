// The chips under the project filter (Pinned, Recent, Active), and the
// threads you marked active under their projects while Active is on.
import { useMemo, useState } from "react";
import { machineFilterOf, projectOfWorktree, setState, threadAgents, useAppState } from "../nebula/store";
import { HERE } from "../nebula/remote";
import { lastPrompt, relativeTime } from "../nebula/status";
import type { Agent, Project } from "../nebula/types";
import { useVisits } from "../nebula/recent";
import { useSidebarPrefs } from "../nebula/sidebarLayout";
import { chipProjects, LIST_CHIPS, parseChip, RECENT_SHOWN, type ListChip } from "../nebula/listChips";
import { SideThreadRow } from "./SideThreadRow";
import { HubNotices } from "./MachineTag";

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

/** The chips, then any lost machine's line (S44). Which machine's threads
 *  show is the machine switch's, under the list (web/machines.tsx); while
 *  it's narrowed to one, that machine shows here too, as a chip that clears it. */
export function ListChips(props: { chip: ListChip | null; onChip: (c: ListChip | null) => void; counts: Record<ListChip, number> }) {
  return (
    <>
      <OnlyChips {...props} />
      <HubNotices />
    </>
  );
}

/** The machine the list is narrowed to, as a chip whose × shows them all. */
function MachineFilterChip() {
  const state = useAppState();
  const on = machineFilterOf(state);
  if (!on) return null;
  const name = on === HERE ? state.prefs.machineName?.trim() || "This Mac" : on;
  return (
    <button
      className="tag-chip list-chip is-on machine-filter-chip"
      onClick={() => setState({ machineFilter: null })}
      title={`Only ${name}'s projects and threads show. Show every machine's again.`}
      aria-label={`Showing only ${name}. Show every machine`}
    >
      {name}
      <span className="machine-filter-x" aria-hidden>
        ×
      </span>
    </button>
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
      <MachineFilterChip />
    </div>
  );
}

/** What an empty chip says, and how to fill it. */
export const CHIP_EMPTY: Record<ListChip, string> = {
  pinned: "No pinned projects. Pin one from its row's pin or its right-click menu.",
  recent: "No recent projects yet.",
  active: "No active threads. Mark one with ⇧⌘A, or Mark active in its menu.",
};

/** A thread marked active; under its own project (`inProject`) it leaves the
 *  project's name out. */
function ThreadRow({ agent, inProject }: { agent: Agent; inProject?: boolean }) {
  const marked = useAppState().prefs.activeThreads?.[agent.id];
  return (
    <li>
      <SideThreadRow agent={agent} inProject={inProject} text={lastPrompt(agent)} ageTitle={marked ? `Marked active ${relativeTime(marked)}` : undefined} />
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
        <ThreadRow key={a.id} agent={a} inProject />
      ))}
    </ul>
  );
}
