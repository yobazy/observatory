// Recent, over the projects on Threads: the work you haven't marked active,
// from every project, the one you last wrote to first, so getting back to a
// thread doesn't take finding its project. What's marked is in Active above.
import { useMemo } from "react";
import { isAssistant } from "../nebula/assistant";
import { chattedAt, isChats } from "../nebula/chats";
import { isHidden } from "../nebula/hiddenProjects";
import { useItems, type Item } from "../nebula/itemsNow";
import { restOf } from "../nebula/moreActive";
import { onMachine } from "../nebula/remote";
import { lastPrompt } from "../nebula/status";
import { RECENT_WORK } from "../nebula/sidebarLayout";
import { leadThreads, machineFilterOf, projectOfWorktree, useAppState } from "../nebula/store";
import { Group } from "./Group";
import type { OpenMenu } from "./SessionRow";
import { SideThreadRow } from "./SideThreadRow";
import "./sidebarRecent.css";

/** The most after "Show N more": older work is under its project. */
const MOST = 30;

/** The work Recent lists, in its order. */
export function useRecentWork(): Item[] {
  const state = useAppState();
  const filter = machineFilterOf(state);
  const threads = useMemo(() => {
    const leads = leadThreads(state);
    return Object.values(state.agents).filter((a) => {
      const p = projectOfWorktree(state, a.worktree_id);
      return !a.archived && !leads.has(a.id) && !!p && !isChats(p) && !isAssistant(p) && !isHidden(state.prefs, p.repo_path) && onMachine(filter, state.machineOf[a.id] ?? null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, state.agents, state.worktrees, state.projects, state.machineOf, state.prefs]);
  const items = useItems(state, threads);
  const marks = state.prefs.activeThreads;
  return useMemo(() => restOf(items, marks).slice(0, MOST), [items, marks]);
}

export function SidebarRecent({ items, onMenu }: { items: Item[]; onMenu: OpenMenu }) {
  if (!items.length) return null;
  return (
    <div className="recent-work">
      <Group id="sidebar.recentWork" title="Recent" order="last messaged first" items={items} limit={RECENT_WORK} hint="Threads from every project that you haven't marked active, the one you last wrote to first. ⇧-click one to mark it.">
        {(shown) => shown.map((i) => <SideThreadRow key={i.key} agent={i.lead} item={i} at={chattedAt(i.lead)} ageTitle="When you last wrote to it" text={lastPrompt(i.lead)} onMenu={onMenu} />)}
      </Group>
    </div>
  );
}
