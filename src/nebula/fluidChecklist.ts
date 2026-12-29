// Fluid follows a checklist across replies in this conversation. Keep the
// transcript immutable: an old message is still a record of what was said.
import { ticksSaid } from "./blockForm.ts";
import type { Checklist } from "./replyBlocks";
import type { Todo } from "./readerTodos";
import type { Entry } from "./transcript";

function labels(lines: string[]) {
  return JSON.stringify(lines.sort());
}

/** A recurring title alone (like "Next steps") isn't a reliable identity. */
export function listKey(list: Checklist) {
  return list.title && JSON.stringify([list.title, list.items.map((i) => i.text).sort()]);
}

/** Only explicit progress counts. A newer plan can fill in the ticks if
 * every task matches. A finished agent, elapsed time and prose can't. */
export function checkedList(list: Checklist, plan: Todo[] | undefined, messages: string[]): Checklist {
  const names = list.items.map((i) => i.text);
  const done = new Set<string>();
  if (plan && labels(plan.map((t) => t.content)) === labels(names)) {
    for (const t of plan) if (t.status === "completed") done.add(t.content);
  }
  for (const message of messages) {
    for (const text of ticksSaid(list.title, names, message)) done.add(text);
  }
  if (!done.size) return list;
  return {
    ...list,
    items: list.items.map((i) => i.state === "open" && done.has(i.text) ? { ...i, state: "done" } : i),
  };
}

/** While walking the transcript backwards, stop attributing answers once a
 * newer list of the same name has appeared. Anonymous lists get only their
 * immediate response. */
export function checklistUpdates() {
  const seen = new Set<string>();
  const answers: string[] = [];
  let next: string | undefined;
  return {
    note(e: Entry) {
      next = e.text;
      if (e.text.includes("I've done these from “")) answers.push(e.text);
    },
    forList(list: Checklist, plan: Todo[] | undefined) {
      const messages = !list.title ? (next ? [next] : []) : seen.has(list.title) ? [] : answers;
      seen.add(list.title);
      return checkedList(list, plan, messages);
    },
  };
}
