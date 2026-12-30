// Workspaces: a named group of one project's threads, with a plan of your own
// beside them. Kept in the desktop prefs; nebula knows nothing of it, and a
// thread is never changed by joining or leaving one. A workspace belongs to
// one checkout of a project on one machine (`machine` and `repo`: two
// machines can have a repo at the same path), and a thread is in one
// workspace at most. Pure, so its tests run under Node; workspaceStore.ts
// saves what these make.
import { readItems, type WorkspaceItem } from "./workspaceItems.ts";
import type { Todo } from "./readerTodos";
import { isChats } from "./chats.ts";
import type { Agent, Project, Worktree } from "./types";

export interface PlanStep {
  id: string;
  text: string;
  done?: boolean;
  /** The workspace's threads this step is about. */
  threads?: string[];
}

export interface Workspace {
  id: string;
  name: string;
  /** The machine its project is on; null for this one. */
  machine: string | null;
  /** The project's main checkout there. */
  repo: string;
  threads: string[];
  plan: PlanStep[];
  items?: WorkspaceItem[];
  /** When it was made or last changed (ms). */
  at: number;
}

export interface WorkspacePrefs {
  workspaces?: Workspace[];
}

/** Which project, on which machine. */
export type Place = Pick<Workspace, "machine" | "repo">;

export const NAME_MAX = 80;
export const STEP_MAX = 500;

const oneLine = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max).trim();
export const cleanName = (name: string) => oneLine(name, NAME_MAX);
export const cleanStep = (text: string) => oneLine(text, STEP_MAX);

export const samePlace = (a: Place, b: Place) => a.machine === b.machine && a.repo === b.repo;

/** An id for something made at `at`; `taken` are those in use. */
export function newId(prefix: string, at: number, taken: readonly string[]): string {
  const base = `${prefix}${at.toString(36)}`;
  let id = base;
  for (let n = 1; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

// ---- reading what's saved ----

const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && !!x))] : []);
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function readPlan(raw: unknown, threads: readonly string[]): PlanStep[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).flatMap((v) => {
    const r = record(v);
    const text = typeof r?.text === "string" ? cleanStep(r.text) : "";
    if (!r || typeof r.id !== "string" || !r.id || seen.has(r.id) || !text) return [];
    seen.add(r.id);
    const about = strings(r.threads).filter((t) => threads.includes(t));
    return [{ id: r.id, text, ...(r.done === true ? { done: true } : {}), ...(about.length ? { threads: about } : {}) }];
  });
}

let last: { raw: unknown; read: Workspace[] } | null = null;

/** The saved workspaces, the garbled ones (a hand-edited file) left out. A
 *  thread listed in two is in the first. */
export function workspacesIn(prefs: { workspaces?: unknown }): Workspace[] {
  const raw = prefs.workspaces;
  if (last && last.raw === raw) return last.read;
  const ids = new Set<string>();
  const placed = new Set<string>();
  const read = (Array.isArray(raw) ? raw : []).flatMap((v): Workspace[] => {
    const r = record(v);
    const name = typeof r?.name === "string" ? cleanName(r.name) : "";
    if (!r || typeof r.id !== "string" || !r.id || ids.has(r.id) || !name || typeof r.repo !== "string" || !r.repo) return [];
    ids.add(r.id);
    const threads = strings(r.threads).filter((t) => !placed.has(t));
    threads.forEach((t) => placed.add(t));
    const machine = typeof r.machine === "string" && r.machine ? r.machine : null;
    const at = typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0;
    const items = readItems(r.items, machine);
    return [{ id: r.id, name, machine, repo: r.repo, threads, plan: readPlan(r.plan, threads), at, ...(items.length && { items }) }];
  });
  last = { raw, read };
  return read;
}

// ---- changing them ----

const edit = (list: Workspace[], id: string, at: number, change: (w: Workspace) => Workspace): Workspace[] =>
  list.map((w) => {
    if (w.id !== id) return w;
    const next = change(w);
    return next === w ? w : { ...next, at };
  });

/** `w` without `threads`, in its plan too. */
function without(w: Workspace, threads: readonly string[]): Workspace {
  if (!w.threads.some((t) => threads.includes(t))) return w;
  return {
    ...w,
    threads: w.threads.filter((t) => !threads.includes(t)),
    plan: w.plan.map((s) => (s.threads?.some((t) => threads.includes(t)) ? about(s, s.threads.filter((t) => !threads.includes(t))) : s)),
  };
}

function about(step: PlanStep, threads: string[]): PlanStep {
  const { threads: _, ...rest } = step;
  return threads.length ? { ...rest, threads } : rest;
}

/** A new workspace, first in the list; its threads leave any other. The
 *  list as it was when the name is blank or the id is taken. */
export function made(list: Workspace[], w: Place & { id: string; name: string; threads: string[]; at: number }): Workspace[] {
  const name = cleanName(w.name);
  if (!name || list.some((x) => x.id === w.id)) return list;
  const threads = [...new Set(w.threads)];
  return [{ id: w.id, name, machine: w.machine, repo: w.repo, threads, plan: [], at: w.at }, ...list.map((x) => without(x, threads))];
}

export const renamed = (list: Workspace[], id: string, name: string, at: number) =>
  edit(list, id, at, (w) => (cleanName(name) && cleanName(name) !== w.name ? { ...w, name: cleanName(name) } : w));

/** `threads` in `id`, and in no other. */
export function joined(list: Workspace[], id: string, threads: readonly string[], at: number): Workspace[] {
  if (!list.some((w) => w.id === id)) return list;
  return edit(
    list.map((w) => (w.id === id ? w : without(w, threads))),
    id,
    at,
    (w) => {
      const more = [...new Set(threads)].filter((t) => !w.threads.includes(t));
      return more.length ? { ...w, threads: [...w.threads, ...more] } : w;
    },
  );
}

export const left = (list: Workspace[], id: string, thread: string, at: number) => edit(list, id, at, (w) => without(w, [thread]));

/** The group goes; its threads aren't touched. */
export const ungrouped = (list: Workspace[], id: string) => list.filter((w) => w.id !== id);

/** An ungrouped workspace put back (Undo), less any thread that has joined
 *  another since. */
export function putBack(list: Workspace[], w: Workspace): Workspace[] {
  if (list.some((x) => x.id === w.id)) return list;
  return [without(w, list.flatMap((x) => x.threads)), ...list];
}

// ---- its plan ----

const inPlan = (list: Workspace[], id: string, at: number, change: (plan: PlanStep[]) => PlanStep[]) =>
  edit(list, id, at, (w) => {
    const plan = change(w.plan);
    return plan === w.plan ? w : { ...w, plan };
  });

const inStep = (list: Workspace[], id: string, step: string, at: number, change: (s: PlanStep) => PlanStep) =>
  inPlan(list, id, at, (plan) => (plan.some((s) => s.id === step) ? plan.map((s) => (s.id === step ? change(s) : s)) : plan));

export function stepAdded(list: Workspace[], id: string, text: string, at: number, threads: readonly string[] = []): Workspace[] {
  const said = cleanStep(text);
  if (!said) return list;
  return edit(list, id, at, (w) => ({
    ...w,
    plan: [...w.plan, about({ id: newId("s", at, w.plan.map((s) => s.id)), text: said }, threads.filter((t) => w.threads.includes(t)))],
  }));
}

/** Copy a thread's checklist once, leaving later edits and checkmarks alone.
 *  Equal wording in a different thread can describe different work. */
export function keepTasks(list: Workspace[], id: string, thread: string, tasks: readonly Todo[], at: number): Workspace[] {
  return edit(list, id, at, (w) => {
    if (!w.threads.includes(thread)) return w;
    const seen = new Set(w.plan.filter((s) => s.threads?.includes(thread)).map((s) => s.text));
    const plan = [...w.plan];
    const ids = plan.map((s) => s.id);
    for (const task of tasks) {
      const text = cleanStep(task.content);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      const step = newId("s", at + plan.length, ids);
      ids.push(step);
      plan.push({ id: step, text, threads: [thread], ...(task.status === "completed" ? { done: true } : {}) });
    }
    return plan.length === w.plan.length ? w : { ...w, plan };
  });
}

export const stepSaid = (list: Workspace[], id: string, step: string, text: string, at: number) =>
  cleanStep(text) ? inStep(list, id, step, at, (s) => ({ ...s, text: cleanStep(text) })) : list;

export const stepDone = (list: Workspace[], id: string, step: string, done: boolean, at: number) =>
  inStep(list, id, step, at, ({ done: _, ...s }) => (done ? { ...s, done: true } : s));

export const stepGone = (list: Workspace[], id: string, step: string, at: number) =>
  inPlan(list, id, at, (plan) => (plan.some((s) => s.id === step) ? plan.filter((s) => s.id !== step) : plan));

/** A step one place up (-1) or down (1). */
export const stepMoved = (list: Workspace[], id: string, step: string, by: -1 | 1, at: number) =>
  inPlan(list, id, at, (plan) => {
    const i = plan.findIndex((s) => s.id === step);
    if (i < 0 || !plan[i + by]) return plan;
    const next = [...plan];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    return next;
  });

/** Whether a step is about `thread`, one of the workspace's own. */
export const stepAbout = (list: Workspace[], id: string, step: string, thread: string, on: boolean, at: number) =>
  edit(list, id, at, (w) => {
    if (!w.threads.includes(thread) || !w.plan.some((s) => s.id === step)) return w;
    return {
      ...w,
      plan: w.plan.map((s) => (s.id === step ? about(s, on ? [...new Set([...(s.threads ?? []), thread])] : (s.threads ?? []).filter((t) => t !== thread)) : s)),
    };
  });

// ---- what the app shows of them ----

export const workspaceOf = (list: readonly Workspace[], thread: string) => list.find((w) => w.threads.includes(thread));

export const progress = (plan: readonly PlanStep[]) => ({
  done: plan.filter((s) => s.done).length,
  all: plan.length,
  next: plan.find((s) => !s.done),
});

/** The app's state as these read it. */
export interface World {
  loaded: boolean;
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
  machineOf: Record<string, string>;
  hubs: Record<string, { loaded: boolean }>;
}

export const placeOfProject = (s: Pick<World, "machineOf">, p: Pick<Project, "id" | "repo_path">): Place => ({ machine: s.machineOf[p.id] ?? null, repo: p.repo_path });

/** Its project, on its machine; undefined while that isn't here. */
export const projectOf = (s: Pick<World, "projects" | "machineOf">, w: Place) => Object.values(s.projects).find((p) => samePlace(placeOfProject(s, p), w));

/** An ordinary thread stays within its project. A projectless chat can be
 *  linked from its own menu to a project on its machine, without moving it. */
export function canJoin(s: Pick<World, "projects" | "worktrees" | "machineOf">, w: Place, agent: Pick<Agent, "worktree_id">): boolean {
  const project = s.projects[s.worktrees[agent.worktree_id]?.project_id ?? ""];
  return !!project && (s.machineOf[project.id] ?? null) === w.machine && (isChats(project) || project.repo_path === w.repo);
}

/** Its threads that aren't in the app: `away` while their machine's haven't
 *  landed, so they may yet be there; else `gone`, deleted. */
export function missing(s: Pick<World, "agents" | "loaded" | "hubs">, w: Workspace): { ids: string[]; why: "away" | "gone" } {
  const landed = w.machine ? !!s.hubs[w.machine]?.loaded : s.loaded;
  return { ids: w.threads.filter((t) => !s.agents[t]), why: landed ? "gone" : "away" };
}

/** The thread to go back to: the one open there last, else the one with the
 *  latest news; an archived one only when there's nothing else. */
export function resumesAt(s: Pick<World, "agents">, w: Workspace, opened?: string): Agent | undefined {
  const here = w.threads.map((t) => s.agents[t]).filter((a): a is Agent => !!a);
  const live = here.filter((a) => !a.archived);
  return live.find((a) => a.id === opened) ?? [...(live.length ? live : here)].sort((a, b) => b.status_changed_at - a.status_changed_at)[0];
}

/** When each workspace was open last on this device, and on which thread. */
export type Opened = Record<string, { at: number; thread: string }>;

export function readOpened(text: string | null): Opened {
  try {
    return Object.fromEntries(
      Object.entries(record(JSON.parse(text ?? "{}")) ?? {}).flatMap(([id, v]) => {
        const r = record(v);
        return typeof r?.at === "number" && typeof r.thread === "string" ? [[id, { at: r.at, thread: r.thread }]] : [];
      }),
    );
  } catch {
    return {};
  }
}

export const usedAt = (w: Workspace, opened: Opened) => Math.max(w.at, opened[w.id]?.at ?? 0);

/** The one you were last in first. */
export const byRecent = (list: readonly Workspace[], opened: Opened) => [...list].sort((a, b) => usedAt(b, opened) - usedAt(a, opened) || a.name.localeCompare(b.name));
