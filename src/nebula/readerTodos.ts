// The todo lists Claude keeps with TodoWrite, read from the steps that set
// them (transcript.rs keeps the call's input), for the Read view to show in
// the thread and docked over the reply box. Kept free of the app so its
// tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/tools/tasks/NativeChatTaskList.tsx,
// src/renderer/src/components/native-chat/tools/tasks/NativeChatDockedTaskList.tsx

import type { Entry, TStep } from "./transcript.ts";

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface Todo {
  content: string;
  status: TodoStatus;
  /** How it's said while under way: "Running the tests". */
  activeForm?: string;
}

const STATUSES = new Set<string>(["pending", "in_progress", "completed"]);

/** A TodoWrite's list, or null when what it was given isn't one. Items
 *  without words are left out; an unknown status reads as pending. */
export function parseTodos(input: unknown): Todo[] | null {
  const todos = (input as { todos?: unknown } | null)?.todos;
  if (!Array.isArray(todos)) return null;
  const out: Todo[] = [];
  for (const t of todos) {
    const content = typeof t?.content === "string" ? t.content.trim() : "";
    if (!content) continue;
    const status = (STATUSES.has(t.status) ? t.status : "pending") as TodoStatus;
    const activeForm = typeof t.activeForm === "string" && t.activeForm.trim() ? t.activeForm.trim() : undefined;
    out.push(activeForm ? { content, status, activeForm } : { content, status });
  }
  return out;
}

/** The list a step set, if it's a TodoWrite. */
export function todosOf(s: TStep): Todo[] | null {
  return s.tool === "TodoWrite" ? parseTodos(s.input) : null;
}

/** The latest turn's todo list, while any of it is left to do: what docks
 *  over the reply box. A list from a turn before your last message has had
 *  its day, done or not. */
export function openTodos(entries: Entry[]): Todo[] | null {
  for (let i = entries.length - 1; i >= 0 && entries[i].kind !== "you"; i--) {
    const steps = entries[i].steps;
    for (let j = steps.length - 1; j >= 0; j--) {
      const list = todosOf(steps[j]);
      if (list) return list.some((t) => t.status !== "completed") ? list : null;
    }
  }
  return null;
}

/** "2/5": how many are done. */
export const todosDone = (list: Todo[]) => `${list.filter((t) => t.status === "completed").length}/${list.length}`;

/** The one under way, as it's said while it runs. */
export function currentTodo(list: Todo[]): string | null {
  const t = list.find((x) => x.status === "in_progress");
  return t ? (t.activeForm ?? t.content) : null;
}
