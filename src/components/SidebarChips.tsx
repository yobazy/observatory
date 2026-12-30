// The chips under the project filter: Pinned and Recent.
import { useMemo, useState } from "react";
import { useAppState } from "../nebula/store";
import type { Project } from "../nebula/types";
import { useVisits } from "../nebula/recent";
import { useSidebarPrefs } from "../nebula/sidebarLayout";
import { chipProjects, LIST_CHIPS, parseChip, type ListChip } from "../nebula/listChips";
import { HubNotices } from "./MachineTag";

const NEEDS_KEY = "observatory.sidebar.needsOnly";
const CHIP_KEY = "observatory.sidebar.listChip";

/** A value remembered per Mac in localStorage. */
export function useRemembered<T>(key: string, read: (raw: string | null) => T, write: (v: T) => string): [T, (v: T) => void] {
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

/** Each chip's projects, by chip; null while none is on. */
export function useChipProjects(projects: Project[], chip: ListChip | null) {
  const state = useAppState();
  const { pinned } = useSidebarPrefs();
  const visits = useVisits();
  return useMemo(() => {
    const inputs = { pinned, visits, current: state.selectedProject ? state.projects[state.selectedProject] : undefined };
    const all = Object.fromEntries(LIST_CHIPS.map((c) => [c, chipProjects(c, projects, inputs)])) as Record<ListChip, Project[]>;
    return { all, shown: chip ? all[chip] : null };
  }, [state, pinned, visits, projects, chip]);
}

const LABEL: Record<ListChip, string> = { pinned: "Pinned", recent: "Last visited" };
const TITLE: Record<ListChip, string> = {
  pinned: "Only the projects you pinned (the pin on a project's row, or its right-click menu)",
  recent: "The projects you were in lately, newest first",
};

/** The chips, then any lost machine's line (S44). Which machine's threads
 *  show is the machine switch's, under the list (web/machines.tsx); while
 *  it's narrowed to one, that machine shows here too, as a chip that clears it.
 *  `waiting`: a search is on, which looks past them until it's cleared. */
export function ListChips(props: { waiting?: boolean; chip: ListChip | null; onChip: (c: ListChip | null) => void; counts: Record<ListChip, number> }) {
  return (
    <>
      <OnlyChips {...props} />
      <HubNotices />
    </>
  );
}

function OnlyChips({ waiting, chip, onChip, counts }: { waiting?: boolean; chip: ListChip | null; onChip: (c: ListChip | null) => void; counts: Record<ListChip, number> }) {
  return (
    <div className={`list-chips${waiting ? " is-waiting" : ""}`} role="group" aria-label="Show only">
      {LIST_CHIPS.map((c) => {
        const on = chip === c;
        return (
          <button
            key={c}
            className={`tag-chip list-chip is-${c}${on ? " is-on" : ""}`}
            aria-pressed={on}
            onClick={() => onChip(on ? null : c)}
            title={waiting ? `The search looks through every project. ${on ? "This is back on" : "Use this"} once you clear it.` : on ? "Show every project again" : TITLE[c]}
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
};
