// The task board's tasks (S173) as workspaces (S207), where they live now.
// Pure, so its tests run under Node; oldTasksStore.ts moves them, once.
import { current, human, type SharedTask } from "./sharedTasks.ts";
import { cleanName, cleanNote, cleanStep, workspaceOf, type Place, type Workspace } from "./workspaces.ts";

/** Always the same, so a task moved twice is there once. */
export const movedId = (t: SharedTask) => `t-${t.id}`;

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** A task as a workspace in `place`, with the threads of its steps that
 *  `joins` lets in. Words too long for a name or a step are kept whole in the
 *  goal, or in the step's note. */
export function asWorkspace(t: SharedTask, place: Place, at: number, joins: (thread: string) => boolean): Workspace {
  const from = current(t);
  const open = from >= 0;
  const id = (n: number) => `s${n + 1}`;
  const title = flat(t.title) || "Untitled task";
  const ids = t.run ? t.steps.slice(from, t.run.end).map((_, n) => id(from + n)) : [];
  // Going, unless it was put off, done, or never begun.
  const going = open && !t.later && (from > 0 || human(t.steps[from]) || !!t.run || !!t.steps[from].thread);
  return {
    id: movedId(t),
    name: cleanName(title),
    machine: place.machine,
    repo: place.repo,
    threads: [...new Set(t.steps.flatMap((s) => (s.thread && joins(s.thread) ? [s.thread] : [])))],
    ...(cleanName(title) !== title && { goal: cleanStep(title) }),
    plan: t.steps.map(({ owner, text, done, note, thread, failed }, n) => {
      const words = cleanStep(text) || "Untitled step";
      const said = cleanNote([words !== flat(text) ? text : "", note ?? ""].filter((x) => x.trim()).join(" · "));
      return { id: id(n), text: words, owner, ...(done && { done }), ...(said && { note: said }), ...(thread && { thread }), ...(failed && { failed: cleanNote(failed) }) };
    }),
    ...(open && t.run && ids.length > 0 && { run: { thread: t.run.thread, token: t.run.token, at: t.run.at, from, ids } }),
    ...(going && { active: at }),
    at,
  };
}

/** The list with it added, unless it's there; a thread in another workspace
 *  stays in that one. */
export function movedIn(list: Workspace[], w: Workspace): Workspace[] {
  if (list.some((x) => x.id === w.id)) return list;
  return [...list, { ...w, threads: w.threads.filter((t) => !workspaceOf(list, t)) }];
}
