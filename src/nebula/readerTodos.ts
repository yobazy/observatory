// The todo lists Claude keeps, read from the steps that set them
// (transcript.rs keeps each call's input and what its result gave back), for
// the Read view to show in the thread and docked over the reply box. Older
// Claude Code sets the whole list with TodoWrite; newer Claude Code builds it
// a task at a time with TaskCreate and TaskUpdate, so that list is replayed
// call by call. Kept free of the app so its tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/tools/tasks/NativeChatTaskList.tsx,
// src/renderer/src/components/native-chat/tools/tasks/NativeChatDockedTaskList.tsx

import { PLANS, type Entry, type TStep } from "./transcript.ts";

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface Todo {
  content: string;
  status: TodoStatus;
  /** How it's said while under way: "Running the tests". */
  activeForm?: string;
}

const STATUSES = new Set<string>(["pending", "in_progress", "completed"]);
const statusOf = (s: unknown): TodoStatus => (STATUSES.has(s as string) ? (s as TodoStatus) : "pending");
const words = (s: unknown) => (typeof s === "string" ? s.trim() : "");

/** A TodoWrite's list, or null when what it was given isn't one. Items
 *  without words are left out; an unknown status reads as pending. */
export function parseTodos(input: unknown): Todo[] | null {
  const todos = (input as { todos?: unknown } | null)?.todos;
  if (!Array.isArray(todos)) return null;
  const out: Todo[] = [];
  for (const t of todos) {
    const content = words(t?.content);
    if (!content) continue;
    const activeForm = words(t.activeForm);
    out.push(todo(content, statusOf(t.status), activeForm));
  }
  return out;
}

const todo = (content: string, status: TodoStatus, activeForm?: string): Todo =>
  activeForm ? { content, status, activeForm } : { content, status };

export const isPlanStep = (s: TStep) => PLANS.has(s.tool);

/** A step's place in the thread, as the replay keys it. */
export const stepKey = (n: number, i: number) => `${n}:${i}`;

/** The plan as it stood after each step that set or read it, by `stepKey`,
 *  and the task each Task step was about, named as it was then. */
export interface Plans {
  after: Map<string, Todo[]>;
  named: Map<string, string>;
}

interface Task extends Todo {
  id: string;
}

/** Task ids are counted up ("1", "2", … "10"): in that order, so a list
 *  reads the same however its creates came back. */
const byId = (a: Task, b: Task) => {
  const x = Number(a.id);
  const y = Number(b.id);
  return Number.isFinite(x) && Number.isFinite(y) ? x - y : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** Every step that set or read the plan, in the thread's order. A TodoWrite
 *  sets the whole list; the Task tools change one task at a time, matched by
 *  the id each TaskCreate's result gave (a task whose create hasn't come back
 *  yet shows at the end, to do). An update to a task this thread never made
 *  (or made before what's kept of it) is passed over, a failed call changes
 *  nothing, and a TaskList puts the list right. Whichever tool was used last
 *  says what the plan is. */
export function replayPlans(entries: Entry[]): Plans {
  const after = new Map<string, Todo[]>();
  const named = new Map<string, string>();
  const tasks = new Map<string, Task>();
  // Creates still waiting on their id, by step.
  const unnumbered = new Map<string, Todo>();
  const taskList = (): Todo[] =>
    [...[...tasks.values()].sort(byId), ...unnumbered.values()].map(({ content, status, activeForm }) =>
      todo(content, status, activeForm),
    );
  for (const e of entries) {
    e.steps.forEach((s, i) => {
      if (!isPlanStep(s) || s.ok === false) return;
      const key = stepKey(e.n, i);
      const input = (s.input ?? {}) as Record<string, unknown>;
      const output = (s.output ?? {}) as Record<string, unknown>;
      switch (s.tool) {
        case "TodoWrite": {
          const list = parseTodos(s.input);
          if (list) after.set(key, list);
          return;
        }
        case "TaskCreate": {
          const content = words(input.subject) || s.target;
          if (!content) return;
          const t = todo(content, "pending", words(input.activeForm));
          const id = words(output.id);
          if (id) tasks.set(id, { ...t, id });
          else unnumbered.set(key, t);
          named.set(key, content);
          break;
        }
        case "TaskUpdate": {
          const t = tasks.get(words(input.taskId));
          if (!t) return;
          named.set(key, t.content);
          if (input.status === "deleted") tasks.delete(t.id);
          else {
            if (STATUSES.has(input.status as string)) t.status = input.status as TodoStatus;
            if (words(input.subject)) t.content = words(input.subject);
            if (words(input.activeForm)) t.activeForm = words(input.activeForm);
          }
          break;
        }
        case "TaskGet":
        case "TaskList": {
          const seen = (s.tool === "TaskGet" ? [output.task] : Array.isArray(output.tasks) ? output.tasks : null) as
            | { id?: unknown; subject?: unknown; status?: unknown }[]
            | null;
          // An empty list is a list: everything's gone.
          if (!seen || (s.tool === "TaskGet" && !seen[0])) return;
          // The whole list as it is: what it leaves out is gone.
          if (s.tool === "TaskList") {
            const was = new Map(tasks);
            tasks.clear();
            unnumbered.clear();
            for (const x of seen) {
              const id = words(x?.id);
              const content = words(x?.subject);
              if (id && content) tasks.set(id, { ...todo(content, statusOf(x.status), was.get(id)?.activeForm), id });
            }
          } else {
            const id = words(seen[0].id);
            const t = tasks.get(id);
            if (t) {
              t.status = statusOf(seen[0].status);
              t.content = words(seen[0].subject) || t.content;
              named.set(key, t.content);
            }
          }
          break;
        }
      }
      after.set(key, taskList());
    });
  }
  return { after, named };
}

/** What a plan step did, for its row: "Added a task", "Finished a task". */
export function planStepSaid(s: TStep): string {
  const input = (s.input ?? {}) as Record<string, unknown>;
  switch (s.tool) {
    case "TaskCreate":
      return "Added a task";
    case "TaskUpdate":
      if (input.status === "completed") return "Finished a task";
      if (input.status === "in_progress") return "Started a task";
      if (input.status === "deleted") return "Removed a task";
      if (input.status === "pending") return "Put a task back";
      return "Changed a task";
    case "TaskList":
      return "Looked over the plan";
    case "TaskGet":
      return "Looked at a task";
    default:
      return "Updated the plan";
  }
}

/** The list a run of steps leaves the plan in, shown once under its last
 *  step that set or read the plan: that step's index and the list. */
export function runPlan(e: Entry, plans: Plans): { at: number; list: Todo[] } | null {
  for (let i = e.steps.length - 1; i >= 0; i--) {
    const list = plans.after.get(stepKey(e.n, i));
    if (list) return { at: i, list };
  }
  return null;
}

/** What one run of steps shows of the plan: the list as it leaves it
 *  (runPlan), and the task each of its Task steps names, by step. None for a
 *  run that doesn't touch the plan. */
export interface EntryPlan {
  run: { at: number; list: Todo[] } | null;
  named: Record<number, string>;
}

export function entryPlan(e: Entry, plans: Plans): EntryPlan | null {
  if (!e.steps.some(isPlanStep)) return null;
  const named: Record<number, string> = {};
  e.steps.forEach((_, i) => {
    const said = plans.named.get(stepKey(e.n, i));
    if (said) named[i] = said;
  });
  return { run: runPlan(e, plans), named };
}

/** The latest turn's todo list, done or not: the phone's Progress strip
 *  (S96). A list from a turn before your last message has had its day. */
export function latestTodos(entries: Entry[], plans: Plans = replayPlans(entries)): Todo[] | null {
  for (let i = entries.length - 1; i >= 0 && entries[i].kind !== "you"; i--) {
    const run = runPlan(entries[i], plans);
    if (run) return run.list;
  }
  return null;
}

/** The latest turn's todo list, while any of it is left to do: what docks
 *  over the reply box. */
export function openTodos(entries: Entry[], plans: Plans = replayPlans(entries)): Todo[] | null {
  const list = latestTodos(entries, plans);
  return list && list.some((t) => t.status !== "completed") ? list : null;
}

/** "2/5": how many are done. */
export const todosDone = (list: Todo[]) => `${list.filter((t) => t.status === "completed").length}/${list.length}`;

/** The one under way, as it's said while it runs. */
export function currentTodo(list: Todo[]): string | null {
  const t = list.find((x) => x.status === "in_progress");
  return t ? (t.activeForm ?? t.content) : null;
}
