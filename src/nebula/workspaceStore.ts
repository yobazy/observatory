// Workspaces (workspaces.ts) in the app: saving a change, the one whose page
// is up, which dialog is open, and which thread was open in each last (kept on
// this device, as the threads open last are).
import { useSyncExternalStore } from "react";
import { newTaskFor } from "../components/Marks";
import { isAssistant } from "./assistant";
import { isChats } from "./chats";
import { OVERLAY_BELOW } from "./inspector";
import { showInspectorTab } from "./inspectorStore";
import { groupsNow } from "./itemsNow";
import { mainOnly } from "./mainOnly";
import { openThread } from "./miniBoardBridge";
import { flash, getState, projectOfWorktree, setState, subscribe, useAppState, type State } from "./store";
import { loadPrefs, savePrefs } from "./theme";
import type { Agent, Project } from "./types";
import { canJoin, setActive, joined, made, newId, placeOfProject, projectOf, putBack, readOpened, resumesAt, ungrouped, workspaceOf, workspacesIn, type Opened, type Workspace } from "./workspaces";
import { workspaceWriter, type Change } from "./workspaceWrite";

const write = workspaceWriter({
  read: async () => (await loadPrefs()) as Record<string, unknown>,
  held: () => getState().prefs.workspaces,
  take: (workspaces) => setState({ prefs: { ...getState().prefs, workspaces: workspaces as Workspace[] | undefined } }),
  save: (workspaces) => savePrefs({ ...getState().prefs, workspaces }),
});

/** Save a change; a failed write is said in the notice line, and resolves false. */
export async function changeWorkspaces(change: Change): Promise<boolean> {
  try {
    await write(change);
    return true;
  } catch (e) {
    flash(`Couldn't save the workspace: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

export const useWorkspaces = (): Workspace[] => workspacesIn(useAppState().prefs);
export const workspaceNow = (id: string) => workspacesIn(getState().prefs).find((w) => w.id === id);

// ---- which thread, and which project ----

/** The thread a workspace holds for `agent`: a review goes with the work it's
 *  of, as it does in every list (S161). */
export function heldAs(s: State, agent: Agent): Agent {
  const builder = groupsNow(s).get(agent.id)?.builder;
  return (builder && s.agents[builder]) || agent;
}

export function workspaceFor(s: State, agent: Agent | undefined): Workspace | undefined {
  if (!agent) return undefined;
  const list = workspacesIn(s.prefs);
  return list.length ? (workspaceOf(list, agent.id) ?? workspaceOf(list, heldAs(s, agent).id)) : undefined;
}

/** Whether a project can have workspaces: not the chats' folder, nor the assistant's. */
export const canLinkThread = (p: Project | undefined): p is Project => !!p && !isAssistant(p);
export const takesWorkspaces = (p: Project | undefined): p is Project => canLinkThread(p) && !isChats(p);

// ---- making and leaving one ----

/** Make one in `project` with `threads`; its id, or null when it wasn't saved. */
export async function makeWorkspace(project: Project, name: string, threads: string[]): Promise<string | null> {
  if (!takesWorkspaces(project)) return null;
  const s = getState();
  const at = Date.now();
  const id = newId("w", at, workspacesIn(s.prefs).map((w) => w.id));
  const place = placeOfProject(s, project);
  const mine = threads.filter((t) => s.agents[t] && canJoin(s, place, s.agents[t]));
  return (await changeWorkspaces((list) => made(list, { ...place, id, name, threads: mine, at }))) ? id : null;
}

/** Put threads in a workspace; those of another project or machine stay out. */
export function joinWorkspace(id: string, threads: string[]): Promise<boolean> {
  const s = getState();
  return changeWorkspaces((list) => {
    const w = list.find((x) => x.id === id);
    return w ? joined(list, id, threads.filter((t) => s.agents[t] && canJoin(s, w, s.agents[t])), Date.now()) : list;
  });
}

/** Put it in the Active group, or take it out, and say which. */
export async function toggleWorkspaceActive(id: string) {
  const w = workspaceNow(id);
  const on = w?.active === undefined;
  if (!w || !(await changeWorkspaces((list) => setActive(list, id, on ? Date.now() : null)))) return;
  flash(on ? `Marked ${w.name} active` : `${w.name} is no longer marked active`);
}

/** The group goes and its threads stay; Undo puts it back, plan and all. */
export async function ungroup(id: string): Promise<boolean> {
  const w = workspaceNow(id);
  if (!w || !(await changeWorkspaces((list) => ungrouped(list, id)))) return false;
  if (getState().view === "workspace" && shown === id) setState({ view: "home" });
  flash(`Ungrouped ${w.name}. Its threads are where they were.`, 8000, { label: "Undo", run: () => void changeWorkspaces((list) => putBack(list, w)) });
  return true;
}

// ---- going to one ----

let shown: string | null = null;
let ask: WorkspaceAsk | null = null;
let opened: Opened = load();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const listen = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The workspace whose page is up, or was last. */
export const useShownWorkspace = () => useSyncExternalStore(listen, () => shown);
export const shownWorkspace = () => shown;
/** Which page it is, without going to it: a relaunch puts the view back itself. */
export function showWorkspace(id: string) {
  shown = id;
  tell();
}
export const openedNow = (id: string) => opened[id]?.thread;
export const useOpened = () => useSyncExternalStore(listen, () => opened);

/** Its page: the whole plan, and its threads. */
export const openWorkspace = mainOnly("workspace", (id: string) => {
  showWorkspace(id);
  setState({ view: "workspace" });
});

/** One of its threads, from anywhere: in the main window, from a thread's own. */
export const goToThread = mainOnly("workspace thread", (id: string) => openThread(id));

/** Back to where you were in it, its plan beside the thread when there's
 *  room; its page when it has no thread to open. */
export function resumeWorkspace(id: string) {
  const w = workspaceNow(id);
  const agent = w && resumesAt(getState(), w, opened[id]?.thread);
  if (!agent) return openWorkspace(id);
  openThread(agent.id);
  if (window.innerWidth >= OVERLAY_BELOW) showInspectorTab("plan");
}

// ---- its dialogs (WorkspaceDialogs.tsx) ----

export type WorkspaceAsk =
  /** Make one: from this thread, or in this project (as listed). */
  | { kind: "new"; thread?: string; project?: string }
  /** Which workspace a thread goes in. */
  | { kind: "pick"; thread: string }
  | { kind: "threads" | "lead" | "rename" | "ungroup"; id: string }
  /** What a lead suggests, to change before it's added (PlanDraft.tsx). */
  | { kind: "draft"; lead: string; key: string };

export const useWorkspaceAsk = () => useSyncExternalStore(listen, () => ask);
export function askWorkspace(next: WorkspaceAsk | null) {
  ask = next;
  tell();
}

// ---- a thread started for one ----

/** New task, in the workspace's project on its machine. */
export function newThreadIn(w: Workspace) {
  const s = getState();
  const project = projectOf(s, w);
  const trees = Object.values(s.worktrees).filter((t) => t.project_id === project?.id);
  const tree = trees.find((t) => t.is_main) ?? trees[0];
  if (!tree) return flash(`${w.name}'s project isn't here right now`);
  newTaskFor(tree.id, w.id);
}

const LANDS_MS = 60_000;

/** Runs `then` once nebula lists a thread and its checkout; never, when it
 *  isn't there within a minute. */
export function onceHere(agent: string, then: () => void) {
  const there = () => {
    const a = getState().agents[agent];
    return !!a && !!projectOfWorktree(getState(), a.worktree_id);
  };
  if (there()) return then();
  const off = subscribe(() => {
    if (!there()) return;
    // First: what's run changes the state too.
    off();
    clearTimeout(timer);
    then();
  });
  const timer = setTimeout(off, LANDS_MS);
}

/** New task started one for `id`: it joins once nebula lists it. `agent` is
 *  null when it isn't one thread, and "dispatch" when it's queued, which
 *  joins by itself once it starts (batchRunner.ts). */
export function startedFor(id: string, agent: string | null) {
  if (agent === "dispatch") return;
  if (!agent) return flash("Once it has started, add it to the workspace from its ⋯ menu", 6000);
  setState({ view: "sessions" });
  onceHere(agent, () => {
    const s = getState();
    const w = workspaceNow(id);
    if (!w) return;
    if (canJoin(s, w, s.agents[agent])) void joinWorkspace(id, [agent]);
    else flash(`${s.agents[agent].name} started in another project or on another machine, so it isn't in ${w.name}`, 6000);
  });
}

// ---- the thread open last in each ----

const KEY = "observatory.workspaces.opened";

function load(): Opened {
  try {
    return readOpened(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

let noted = "";
function note() {
  const s = getState();
  const sel = s.selectedSession;
  // Behind Home it's only remembered, not looked at.
  const id = s.view === "sessions" && sel && "Agent" in sel ? sel.Agent : null;
  const w = id ? workspaceFor(s, s.agents[id]) : undefined;
  const now = w ? `${w.id} ${id}` : "";
  if (now === noted) return;
  noted = now;
  if (!w || !id) return;
  // Read again: a thread's own window writes it too.
  const ids = new Set(workspacesIn(s.prefs).map((x) => x.id));
  opened = Object.fromEntries(Object.entries({ ...load(), [w.id]: { at: Date.now(), thread: heldAs(s, s.agents[id]).id } }).filter(([k]) => ids.has(k)));
  try {
    localStorage.setItem(KEY, JSON.stringify(opened));
  } catch {
    // A convenience: without it, a workspace opens on its latest thread.
  }
  tell();
}
subscribe(note);
