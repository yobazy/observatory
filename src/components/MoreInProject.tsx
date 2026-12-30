// Under the Active group: the threads of the project you're in that aren't
// marked active, to look through and mark without leaving what's open. Closed
// it's one line with their count; ⌥⌘A opens it and gives it the keys. Beside
// it is every other project, to look in without going to Threads.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAssistant } from "../nebula/assistant";
import { byName } from "../nebula/byName";
import { chattedAt, isChats } from "../nebula/chats";
import { useItems, type Item } from "../nebula/itemsNow";
import { useLitThread } from "../nebula/litThread";
import { moreShown, restOf, showMore, takeKeys, useMoreShown } from "../nebula/moreActive";
import { toggleActive } from "../nebula/organize";
import { onMachine } from "../nebula/remote";
import { getSidebarPrefs, setSidebarPrefs } from "../nebula/sidebarLayout";
import { lastPrompt } from "../nebula/status";
import { getState, listedProject, machineFilterOf, projectAgents, setState, sortedProjects, threadListedUnder, useAppState } from "../nebula/store";
import { workspaceFor } from "../nebula/workspaceStore";
import { Fold } from "./Fold";
import { Group } from "./Group";
import { PreviewArea } from "./HoverPreview";
import { SideThreadRow } from "./SideThreadRow";
import type { OpenMenu } from "./SessionRow";
import { selectAgent } from "./selectAgent";

/** Shown before "Show N more". */
const SHOWN = 8;

/** ⌥⌘A and ⌘K: open or close it, bringing back a list that's put away. */
export function toggleMoreInProject(listHidden: boolean, showList: () => void) {
  const covered = getState().view === "settings" || (getState().view !== "inbox" && getSidebarPrefs().page === "chats");
  if (moreShown() && !listHidden && !covered) return showMore(false, true);
  if (getState().view === "settings") setState({ view: "sessions" });
  if (getSidebarPrefs().page === "chats") setSidebarPrefs({ page: "threads" });
  if (listHidden) showList();
  showMore(true, true);
}

/** `pick`: another project can be looked in from here. */
export function MoreInProject({ folded, pick = false, onMenu }: { folded: boolean; pick?: boolean; onMenu: OpenMenu }) {
  const state = useAppState();
  const open = useMoreShown();
  const lit = useLitThread();
  // Beside Decisions, the project of the card you're on.
  const card = state.view === "inbox" && lit ? state.agents[lit] : undefined;
  const here = card ? threadListedUnder(state, card) : state.selectedProject && listedProject(state, state.selectedProject);
  // Picked here, until you open something in another project.
  const [looking, setLooking] = useState<{ id: string; from: string | null } | null>(null);
  const id = pick && looking && looking.from === (here || null) && state.projects[looking.id] ? looking.id : here;
  const lookIn = (to: string) => {
    setLooking({ id: to, from: here || null });
    showMore(true);
  };
  const project = id ? state.projects[id] : undefined;
  const filter = machineFilterOf(state);
  const threads = useMemo(
    () => (id ? projectAgents(state, id).filter((a) => onMachine(filter, state.machineOf[a.id] ?? null)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, filter, state.agents, state.worktrees, state.projects, state.machineOf, state.prefs],
  );
  const items = useItems(state, threads);
  const marks = state.prefs.activeThreads;
  const rest = useMemo(() => restOf(items, marks, (t) => workspaceFor(state, t)?.active !== undefined), [items, marks, state]);
  const none = !project || isChats(project) || isAssistant(project);
  // No rows to take the keys now, so none takes them once a project opens.
  useLayoutEffect(() => {
    if (open && none) takeKeys();
  });
  const others = pick && !folded ? <OtherProjects at={none ? null : project.id} onPick={lookIn} /> : null;
  if (none) return open || others ? <div className="more-active more-line">{others ?? <p className="more-none">Open a project to see its other threads here.</p>}</div> : null;
  if (!open && (folded || (!rest.length && !others))) return null;
  return (
    <div className="more-active">
      <div className="more-line">
      <button
        type="button"
        className="more-head"
        aria-expanded={open}
        aria-keyshortcuts="Alt+Meta+A"
        onClick={() => showMore(!open)}
        title={`${open ? "Fold away" : "Show"} the threads in ${project.name} you haven't marked active (⌥⌘A)`}
      >
        <span className="chev" aria-hidden>
          ▸
        </span>
        <span className="more-name">More in {project.name}</span>
        <span className="projects-count">{rest.length}</span>
      </button>
      {others}
      </div>
      <Fold open={open}>
        <Rows key={project.id} id={project.id} items={rest} onMenu={onMenu} />
      </Fold>
    </div>
  );
}

/** Every project, to see its threads here. A menu of the system's own, so
 *  typing a name goes to it. */
function OtherProjects({ at, onPick }: { at: string | null; onPick: (id: string) => void }) {
  const state = useAppState();
  const all = byName(sortedProjects(state).filter((p) => !isChats(p) && !isAssistant(p)));
  if (all.length < (at ? 2 : 1)) return null;
  return (
    <label className="more-pick" title="See another project's threads here">
      <span aria-hidden>{at ? "Other project" : "Threads in a project"} ▾</span>
      <select value={at ?? ""} onChange={(e) => onPick(e.target.value)} aria-label="Show threads in">
        {!at && <option value="" disabled hidden />}
        {all.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Rows({ id, items, onMenu }: { id: string; items: Item[]; onMenu: OpenMenu }) {
  const list = useRef<HTMLUListElement>(null);
  // The row the keys are on, and its place, for when it's marked and leaves.
  const at = useRef<{ el: Element; i: number } | null>(null);
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-agent]") ?? [])];
  useLayoutEffect(() => {
    if (moreShown() && takeKeys()) (rows()[0] ?? list.current)?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    const was = at.current;
    if (!was || was.el.isConnected || document.activeElement !== document.body) return;
    const left = rows();
    (left[Math.min(was.i, left.length - 1)] ?? list.current)?.focus();
  }, [items]);
  return (
    <PreviewArea className="active-rows more-rows">
      <ul
        ref={list}
        tabIndex={-1}
        onFocus={(e) => {
          const li = e.target.closest("li");
          at.current = li && { el: e.target, i: rows().findIndex((r) => li.contains(r)) };
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            return showMore(false, true);
          }
          const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (!by || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          const all = rows();
          const here = all.findIndex((r) => r.closest("li")?.contains(e.target as Node));
          all[Math.max(0, Math.min(all.length - 1, here + by))]?.focus();
        }}
      >
        <Group id={`active.more.${id}`} items={items} limit={SHOWN} inList>
          {(shown) =>
            shown.map((item) => (
              <li key={item.key} className="active-row is-more">
                <SideThreadRow
                  agent={item.lead}
                  item={item}
                  inProject
                  at={chattedAt(item.lead)}
                  ageTitle="When you last wrote to it"
                  text={lastPrompt(item.lead)}
                  onOpen={() => selectAgent(item.opens)}
                  onMenu={onMenu}
                />
                <button type="button" className="feed-act active-answer" onClick={() => void toggleActive(item.lead)} aria-label={`Mark ${item.lead.name} active`} title="Mark active (A, or ⇧-click the row)">
                  Mark active
                </button>
              </li>
            ))
          }
        </Group>
        {!items.length && <li className="more-none">Every thread here is under Active.</li>}
      </ul>
    </PreviewArea>
  );
}
