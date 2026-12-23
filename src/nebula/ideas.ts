// The Ideas inbox (ideaList.ts has its rules): kept in the desktop prefs,
// beside the folders and tags, so they survive launches and nothing on the
// daemon's side knows of them. Nothing here drops an idea on its own; only
// Delete does.
import { useMemo, useSyncExternalStore } from "react";
import { flash, getState, setState, useAppState } from "./store";
import { savePrefs } from "./theme";
import { patched, type Idea } from "./ideaList";
import { listedRepo, underListed } from "./ideaProject";
import { UNDO_MS } from "./markDone";
import { accepted, withField, type Field, type Rice } from "./rice";
import { acceptThreads, withMotionField, withThreadField } from "./riceMotion";

async function save(change: (ideas: Idea[]) => Idea[]): Promise<boolean> {
  const prefs = getState().prefs;
  try {
    await savePrefs({ ...prefs, ideas: change(prefs.ideas ?? []) });
    return true;
  } catch (e) {
    flash(`Couldn't save the idea: ${e instanceof Error ? e.message : e}`);
    return false;
  }
}

const NONE: Idea[] = [];

/** Every idea, each under the project the list shows it as. */
export function useIdeas(): Idea[] {
  const { prefs, projects, machineOf, repoOf } = useAppState();
  const ideas = prefs.ideas ?? NONE;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => underListed(getState(), ideas), [ideas, projects, machineOf, repoOf]);
}

const newId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Ideas added and saved. Any that couldn't be are taken back out: what was
 *  written stays in its box, and saving that again would add it twice. */
async function saveNew(made: Idea[]): Promise<boolean> {
  if (await save((all) => [...made, ...all])) return true;
  setState((s) => ({ prefs: { ...s.prefs, ideas: (s.prefs.ideas ?? []).filter((i) => !made.some((m) => m.id === i.id)) } }));
  return false;
}

/** Write an idea down; it goes first in its project. */
export async function addIdea(text: string, project: string | null, source: Idea["source"], more: Partial<Idea> = {}) {
  const idea: Idea = { id: newId(), text: text.trim(), project: listedRepo(getState(), project), createdAt: Date.now(), source, ...more };
  if (!idea.text) return null;
  return (await saveNew([idea])) ? idea : null;
}

/** Write several down in one save (a park, park.ts); they go first, in order. */
export async function addIdeas(list: Omit<Idea, "id" | "createdAt">[]): Promise<Idea[] | null> {
  const now = Date.now();
  const made = list.map((i): Idea => ({ ...i, id: newId(), createdAt: now, text: i.text.trim() || "Untitled", project: listedRepo(getState(), i.project) }));
  if (!made.length) return [];
  return (await saveNew(made)) ? made : null;
}

export function updateIdea(id: string, patch: Partial<Idea>) {
  return save((all) => patched(all, [id], patch));
}

export function deleteIdeas(ids: string[]) {
  return save((all) => all.filter((i) => !ids.includes(i.id)));
}

/** Done by hand, or back to open. */
export function setDone(ids: string[], done: boolean) {
  const at = done ? Date.now() : null;
  return save((all) => patched(all, ids, { doneAt: at, ...(done ? {} : { startedAs: null }) }));
}

/** Marked done, with a way back: they leave the page at once. Whether it
 *  could be saved. */
export async function finishIdeas(ids: string[]): Promise<boolean> {
  if (!(await setDone(ids, true))) return false;
  // Back as they were: one that was started is still started.
  const undo = () => void save((all) => patched(all, ids, { doneAt: null }));
  flash(ids.length === 1 ? "Idea done" : `${ids.length} ideas done`, UNDO_MS, { label: "Undo", run: undo });
  return true;
}

/** Started as a task (the agent's id), or sent to Dispatch. */
export function markStarted(ids: string[], as: string) {
  return save((all) => patched(all, ids, { startedAs: as }));
}

/** One RICE field set by hand (the Matrix, rice.ts); undefined clears it. */
export function setScore(id: string, field: Field, value: number | undefined) {
  return save((all) => patched(all, [id], (i) => ({ rice: withField(i.rice, field, value) })));
}

/** One field of a started idea in motion (S112): Effort goes to `left`,
 *  its estimate kept for if it's ever reopened. */
export function setMotionIdeaScore(id: string, field: Field, value: number | undefined) {
  return save((all) => patched(all, [id], (i) => ({ rice: withMotionField(i.rice, field, value) })));
}

/** Suggested scores kept as they are, yours now. */
export function acceptScores(ids: string[]) {
  return save((all) => patched(all, ids, (i) => ({ rice: accepted(i.rice) })));
}

/** Lay a change over every idea at once (Suggest scores' merge). */
export function changeIdeas(change: (ideas: Idea[]) => Idea[]) {
  return save(change);
}

/** A thread's own score (S112, riceMotion.ts), kept by agent id. prune.ts drops
 *  an archived thread's once every machine's threads are in. */
async function saveThreadRice(change: (rec: Record<string, Rice> | undefined) => Record<string, Rice>) {
  const prefs = getState().prefs;
  try {
    await savePrefs({ ...prefs, threadRice: change(prefs.threadRice) });
  } catch (e) {
    flash(`Couldn't save the thread's score: ${e instanceof Error ? e.message : e}`);
  }
}

/** One RICE field of a thread in motion set by hand; undefined clears it. */
export function setThreadScore(id: string, field: Field, value: number | undefined) {
  return saveThreadRice((rec) => withThreadField(rec, id, field, value));
}

/** Threads' suggested scores kept as they are. */
export function acceptThreadScores(ids: string[]) {
  return saveThreadRice((rec) => acceptThreads(rec, ids));
}

/** Lay a change over every thread's score at once (Suggest scores' merge). */
export function changeThreadRice(change: (rec: Record<string, Rice> | undefined) => Record<string, Rice>) {
  return saveThreadRice(change);
}

/** A project's Reach, which its ideas inherit; undefined clears it. */
export async function setProjectReach(repo: string, value: number | undefined) {
  const prefs = getState().prefs;
  const projectReach = { ...prefs.projectReach };
  if (value === undefined) delete projectReach[repo];
  else projectReach[repo] = value;
  try {
    await savePrefs({ ...prefs, projectReach });
  } catch (e) {
    flash(`Couldn't save the project's reach: ${e instanceof Error ? e.message : e}`);
  }
}

// ---- which project the view opens on ----

let focus: string | undefined;
const listeners = new Set<() => void>();

/** The project the Ideas view is narrowed to: a repo path, "unsorted", or every one. */
export function useIdeasFocus(): string | undefined {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => focus,
  );
}

export function setIdeasFocus(next: string | undefined) {
  focus = next;
  listeners.forEach((l) => l());
}

/** Open the Ideas view, on one project or all of them. */
export function openIdeas(project?: string) {
  setIdeasFocus(project);
  setState({ view: "ideas" });
}
