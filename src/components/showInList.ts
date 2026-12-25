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
import { revealPatch } from "../nebula/showInList";

type Ask = { project: string; agent?: string };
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
export const showInList = mainOnly("show in list", (project: string, agent?: string) => {
  // A review is listed as part of the work it's of (S161).
  const s = getState();
  const row = agent && s.agents[agent] ? itemOf(s, s.agents[agent]).lead.id : agent;
  set({ project: listedProject(s, project), agent: row });
});

/** The app's half: brings the list back, on its Threads page. */
export function useListForAsk(open: () => void) {
  const asked = useAsk();
  const run = useRef(open);
  run.current = open;
  useLayoutEffect(() => {
    if (asked) run.current();
  }, [asked]);
}

/** The list's half: `clear` drops its filter, Needs you and chip, and the
 *  machine filter goes when it hides them; then the project opens, its
 *  folder too, and scrolls into view with the thread. */
export function useShowInList(clear: () => void) {
  const asked = useAsk();
  const run = useRef(clear);
  run.current = clear;
  useEffect(() => {
    if (!asked) return;
    const { prefs, projects } = getState();
    const project = projects[asked.project];
    if (!project) return set(null);
    run.current();
    setSidebarPrefs((p) => openOnPick(p, project.id));
    setState(revealPatch(getState(), project.id, asked.agent));
    if (isHidden(prefs, project.repo_path)) {
      flash(`${project.name} is hidden from the list. It's under Hidden, at the list's foot.`);
      return set(null);
    }
    const folder = prefs.projectFolders?.find((f) => f.collapsed && f.projects.includes(project.repo_path));
    if (folder) void toggleFolder(folder.id).catch((e) => flash(String(e)));
    // Once what opens has opened, so the rows are where they'll stay.
    const timer = window.setTimeout(() => {
      set(null);
      const list = document.querySelector(".column-sidebar .sidebar-scroll");
      const row = list?.querySelector(".project-row.is-selected");
      if (!list || !row) return;
      const thread = asked.agent && row.closest("li")?.querySelector(`[data-agent="${CSS.escape(asked.agent)}"]`);
      // Both, when they fit; else the thread, midway down: under a project
      // with a long list, its name alone wouldn't say where the thread is.
      const fits = thread && thread.getBoundingClientRect().bottom - row.getBoundingClientRect().top < list.clientHeight;
      const behavior = reducedMotion() ? "auto" : "smooth";
      const box = list.getBoundingClientRect();
      if (thread && !fits) {
        const at = thread.getBoundingClientRect();
        return list.scrollBy({ top: (at.top + at.bottom - box.top - box.bottom) / 2, behavior });
      }
      const [top, foot] = [row.getBoundingClientRect(), (thread || row).getBoundingClientRect()];
      if (top.top < box.top || foot.bottom > box.bottom) list.scrollBy({ top: top.top - box.top - 8, behavior });
    }, T.layout + 60);
    return () => clearTimeout(timer);
  }, [asked]);
}
