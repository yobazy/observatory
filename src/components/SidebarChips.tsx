// The chips under the project filter (Pinned, Recent, Active), and the
// threads you marked active under their projects while Active is on, the
// chats among them last.
import { useMemo, useState } from "react";
import { threadAgents, threadListedUnder, useAppState } from "../nebula/store";
import { lastPrompt, relativeTime } from "../nebula/status";
import { itemsHolding, useItemFacts, type Item } from "../nebula/itemsNow";
import type { Agent, Project } from "../nebula/types";
import { useVisits } from "../nebula/recent";
import { useSidebarPrefs } from "../nebula/sidebarLayout";
import { chipProjects, LIST_CHIPS, parseChip, type ListChip } from "../nebula/listChips";
import { activeChats } from "../nebula/chats";
import { ChatRows, useChats } from "./ChatsList";
import { SideThreadRow } from "./SideThreadRow";
import type { OpenMenu } from "./SessionRow";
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
    for (const { item } of itemsHolding(state, activeAgents(state))) {
      const id = threadListedUnder(state, item.lead);
      if (id) active[id] = (active[id] ?? 0) + 1;
    }
    const inputs = { pinned, visits, active, current: state.selectedProject ? state.projects[state.selectedProject] : undefined };
    const all = Object.fromEntries(LIST_CHIPS.map((c) => [c, chipProjects(c, projects, inputs)])) as Record<ListChip, Project[]>;
    return { all, shown: chip ? all[chip] : null, activeThreads: Object.values(active).reduce((n, k) => n + k, 0) };
  }, [state, pinned, visits, projects, chip]);
}

const LABEL: Record<ListChip, string> = { pinned: "Pinned", recent: "Recent", active: "Active" };
const TITLE: Record<ListChip, string> = {
  pinned: "Only the projects you pinned (the pin on a project's row, or its right-click menu)",
  recent: "The projects you were in lately, newest first",
  active: "Projects with threads you marked active (⇧-click or ⇧⌘A), and those threads under each, then your active chats",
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
  active: "No active threads. ⇧-click one to mark it, or press ⇧⌘A with it open.",
};

/** A thread marked active; under its own project (`inProject`) it leaves the
 *  project's name out. */
function ThreadRow({ agent, item, inProject, onMenu }: { agent: Agent; item: Item; inProject?: boolean; onMenu: OpenMenu }) {
  const marked = useAppState().prefs.activeThreads?.[agent.id];
  return (
    <li>
      <SideThreadRow agent={item.lead} item={item} inProject={inProject} onMenu={onMenu} text={lastPrompt(item.lead)} ageTitle={marked ? `Marked active ${relativeTime(marked)}` : undefined} />
    </li>
  );
}

/** Under a project while Active is on: its threads marked active. */
export function ActiveThreads({ projectId, onMenu }: { projectId: string; onMenu: OpenMenu }) {
  const state = useAppState();
  useItemFacts();
  const mine = itemsHolding(state, activeAgents(state).filter((a) => threadListedUnder(state, a) === projectId));
  if (!mine.length) return null;
  return (
    <ul className="active-threads" aria-label="Active threads">
      {mine.map(({ item, found }) => (
        <ThreadRow key={item.key} agent={found[0]} item={item} inProject onMenu={onMenu} />
      ))}
    </ul>
  );
}

/** The chats Active lists: they're in no project, so they come after them.
 *  With Needs you on, only those waiting, working or unread. */
export function useActiveChats(on: boolean, needsOnly: boolean): Agent[] {
  const marks = useAppState().prefs.activeThreads;
  const chats = useChats();
  if (!on) return [];
  return activeChats(chats, marks).filter((c) => !needsOnly || c.status === "needs_feedback" || c.status === "running" || c.unseen);
}

export function ActiveChats({ chats, onMenu }: { chats: Agent[]; onMenu: OpenMenu }) {
  if (!chats.length) return null;
  return (
    <section className="chats-day" aria-label="Active chats">
      <h3>Chats</h3>
      <ChatRows chats={chats} onMenu={onMenu} />
    </section>
  );
}
