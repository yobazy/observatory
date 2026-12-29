// Moves the task board's saved tasks (S173) into workspaces (oldTasks.ts),
// once each. The old copy is only ever read: which have moved is kept beside
// it, so one you ungroup later doesn't come back. A task whose project isn't
// here waits on Home for you to say where it goes.
import { useEffect, useSyncExternalStore } from "react";
import { allLanded, projectLanded } from "./landed";
import { machineList } from "./machines";
import { asWorkspace, movedId, movedIn } from "./oldTasks";
import { parseBoard, type SharedTask } from "./sharedTasks";
import { flash, getState, useAppState, type State } from "./store";
import type { Project } from "./types";
import { canJoin, placeOfProject } from "./workspaces";
import { changeWorkspaces, openWorkspace, takesWorkspaces } from "./workspaceStore";

const KEY = "observatory.sharedTasks.v1";
const MOVED = "observatory.sharedTasks.moved";

let left: SharedTask[] | undefined;
const listeners = new Set<() => void>();
const listen = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

function movedIds(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(MOVED) ?? "[]");
    return Array.isArray(ids) ? ids.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function waiting(): SharedTask[] {
  if (left) return left;
  try {
    const moved = new Set(movedIds());
    left = parseBoard(localStorage.getItem(KEY)).tasks.filter((t) => !moved.has(t.id));
  } catch {
    left = [];
    queueMicrotask(() => flash("The old Task board's tasks couldn't be read, so they weren't moved. They're still saved on this device.", 10_000));
  }
  return left;
}

function settle(ids: readonly string[]) {
  localStorage.setItem(MOVED, JSON.stringify([...new Set([...movedIds(), ...ids])]));
  left = undefined;
  listeners.forEach((l) => l());
}

/** Put tasks in their projects; whether they were saved there. */
async function move(pairs: readonly (readonly [SharedTask, Project])[]): Promise<boolean> {
  const s = getState();
  const at = Date.now();
  const made = pairs.map(([t, p]) => {
    const place = placeOfProject(s, p);
    return asWorkspace(t, place, at, (id) => !!s.agents[id] && !s.agents[id].archived && canJoin(s, place, s.agents[id]));
  });
  if (!(await changeWorkspaces((list) => made.reduce(movedIn, list)))) return false;
  settle(pairs.map(([t]) => t.id));
  return true;
}

const homeOf = (s: State, t: SharedTask) => (takesWorkspaces(s.projects[t.project]) ? s.projects[t.project] : undefined);

let moving = false;
/** Mount once, in the main window (appHooks.ts): each task goes over when its
 *  project's threads are in. */
export function useMoveOldTasks() {
  const s = useAppState();
  const tasks = useSyncExternalStore(listen, waiting);
  useEffect(() => {
    if (moving || !tasks.length) return;
    const pairs = tasks.flatMap((t) => {
      const p = homeOf(s, t);
      return p && projectLanded(s, p.id) ? [[t, p] as const] : [];
    });
    if (!pairs.length) return;
    moving = true;
    void move(pairs)
      .then((ok) => ok && flash(pairs.length === 1 ? `“${pairs[0][0].title}” moved from the Task board to a workspace` : `${pairs.length} tasks moved from the Task board to workspaces, under their projects`, 10_000))
      .finally(() => (moving = false));
  }, [s.projects, s.hubs, s.loaded, tasks]);
}

/** Whether every machine has answered, or can't be reached. */
const allTried = (s: State) => allLanded(s) || (s.loaded && machineList(s.prefs).every((m) => s.hubs[m.name]?.loaded || s.hubs[m.name]?.state === "unreachable"));

/** The tasks whose project isn't here, for Home to ask about. */
export function useHomelessTasks(): SharedTask[] {
  const s = useAppState();
  const tasks = useSyncExternalStore(listen, waiting);
  return allTried(s) ? tasks.filter((t) => !homeOf(s, t)) : [];
}

export async function moveTaskTo(t: SharedTask, project: Project) {
  if (await move([[t, project]])) openWorkspace(movedId(t));
}

/** Not wanted: Home stops asking. Its old copy stays, and Undo asks again. */
export function leaveTask(t: SharedTask) {
  settle([t.id]);
  flash(`Left “${t.title}” out`, 8000, {
    label: "Undo",
    run: () => {
      localStorage.setItem(MOVED, JSON.stringify(movedIds().filter((id) => id !== t.id)));
      settle([]);
    },
  });
}
