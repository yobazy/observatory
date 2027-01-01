// "Show in the list": from a thread's top band to its project in the sidebar,
// with the thread under it, however the list was filtered, folded or hidden.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { isHidden } from "../nebula/hiddenProjects";
import { itemOf } from "../nebula/itemsNow";
import { mainOnly } from "../nebula/mainOnly";
import { T } from "../nebula/motion";
import { toggleFolder } from "../nebula/organize";
import { reducedMotion } from "../nebula/reducedMotion";
import { openOnPick, setSidebarPrefs } from "../nebula/sidebarLayout";
import { flash, getState, listedProject, setState } from "../nebula/store";
import { listPageOf, revealPatch } from "../nebula/showInList";
import type { Agent } from "../nebula/types";
import { selectAgent } from "./selectAgent";
import { listPutAway } from "./useListHidden";

/** `passing`: you went to the thread, rather than asking for it in the list,
 *  so a list of projects that's folded away stays so. */
type Ask = { project: string; agent?: string; passing?: boolean };
/** Waiting for the list, which may be sliding back in. */
let ask: Ask | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const set = (next: Ask | null) => {
  ask = next;
  listeners.forEach((l) => l());
};
const useAsk = () => useSyncExternalStore(subscribe, () => ask);

/** Show a project in the list, by the id it's listed under or its twin's. */
export const showInList = mainOnly("show in list", (project: string, agent?: string, passing?: boolean) => {
  // A review is listed as part of the work it's of (S161).
  const s = getState();
  const row = agent && s.agents[agent] ? itemOf(s, s.agents[agent]).lead.id : agent;
  set({ project: listedProject(s, project), agent: row, passing });
});

/** Turn the list to a project ⌘K went to, and the thread, whichever page it
 *  was on. A list you hid with ⌘B stays hidden, and is there once it's back. */
export function turnList(project: string, agent?: string) {
  const page = listPageOf(getState().projects[project]);
  if (page === "threads" && !listPutAway()) showInList(project, agent, !!agent);
  else if (page) setSidebarPrefs({ page });
}

export function turnListTo(agent: Agent) {
  const project = getState().worktrees[agent.worktree_id]?.project_id;
  if (project) turnList(project, agent.id);
}

/** Open a thread, and turn the list to it. */
export function openInList(agent: Agent) {
  selectAgent(agent);
  turnListTo(agent);
}

/** The app's half: brings the list back, on its Threads page. */
export function useListForAsk(open: () => void) {
  const asked = useAsk();
  const run = useRef(open);
  run.current = open;
  useLayoutEffect(() => {
    if (asked) run.current();
  }, [asked]);
}

/** How far down the page an element is laid out, before any scrolling. Not
 *  its box on screen: a row gliding in from the search's results (ListMotion)
 *  is still on its way when this is asked. */
function placeOf(el: HTMLElement): number {
  let top = 0;
  for (let at: Element | null = el; at instanceof HTMLElement; at = at.offsetParent) top += at.offsetTop;
  return top;
}

/** The list's half: `clear` drops its filter, Needs you and chip, and the
 *  machine filter goes when it hides them; then the project opens, its
 *  folder too, and scrolls into view with the thread. */
export function useShowInList(clear: (passing: boolean) => void) {
  const asked = useAsk();
  const run = useRef(clear);
  run.current = clear;
  useEffect(() => {
    if (!asked) return;
    const { prefs, projects } = getState();
    const project = projects[asked.project];
    if (!project) return set(null);
    run.current(!!asked.passing);
    setSidebarPrefs((p) => openOnPick(p, project.id));
    setState(revealPatch(getState(), project.id, asked.agent));
    if (isHidden(prefs, project.repo_path)) {
      flash(`${project.name} is hidden from the list. It's under Hidden, at the list's foot.`);
      return set(null);
    }
    const folder = prefs.projectFolders?.find((f) => f.collapsed && f.projects.includes(project.repo_path));
    if (folder) void toggleFolder(folder.id).catch((e) => flash(String(e)));
    // A busy window may only have started opening Projects when the
    // usual layout delay ends. Scrolling before it grows stops short.
    let live = true;
    const timer = window.setTimeout(async () => {
      const list = document.querySelector<HTMLElement>(".column-sidebar .sidebar-scroll");
      const fold = list?.querySelector("#sidebar-projects")?.closest(".fold.is-shown");
      if (fold) await Promise.allSettled(fold.getAnimations().map((a) => a.finished));
      if (!live || ask !== asked) return;
      set(null);
      const row = list?.querySelector<HTMLElement>(".project-row.is-selected");
      if (!list || !row) return;
      const thread = asked.agent && row.closest("li")?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(asked.agent)}"]`);
      const behavior = reducedMotion() ? "auto" : "smooth";
      const top = placeOf(row) - placeOf(list);
      const from = thread ? placeOf(thread) - placeOf(list) : top;
      const foot = from + (thread || row).offsetHeight;
      const tall = list.clientHeight;
      // Both, when they fit; else the thread, midway down: under a project
      // with a long list, its name alone wouldn't say where the thread is.
      if (foot - top >= tall) list.scrollTo({ top: (from + foot - tall) / 2, behavior });
      else if (top < list.scrollTop || foot > list.scrollTop + tall) list.scrollTo({ top: top - 8, behavior });
    }, T.layout + 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asked]);
}
