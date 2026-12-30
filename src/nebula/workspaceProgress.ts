// A projection of a conversation, never a second editable copy. A later
// checklist can reopen something, and a finished turn needn't finish a task.
import { checklistUpdates } from "./fluidChecklist.ts";
import { partsOf } from "./replyBlocks.ts";
import { replayPlans, runPlan, type Plans, type Todo } from "./readerTodos.ts";
import type { Entry } from "./transcript";

export interface ThreadPlan {
  title: string;
  tasks: Todo[];
  /** When it was last said, Unix seconds. */
  at?: number;
}

/** Keep the latest explicit list across turns, alongside any different
 * plan the agent is executing this turn. Skip prose, quotations and tools
 * that failed. No parsing of completion claims from natural language. */
export function progressIn(entries: Entry[], plans: Plans = replayPlans(entries)): ThreadPlan[] {
  const updates = checklistUpdates();
  let live: Todo[] | undefined;
  let liveAt: number | undefined;
  let recent: Todo[] | undefined;
  let currentTurn = true;
  const lists: ThreadPlan[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.kind === "you") {
      updates.note(entry);
      currentTurn = false;
    } else if (!recent && entry.kind === "steps") {
      recent = runPlan(entry, plans)?.list;
      if (currentTurn && recent) [live, liveAt] = [recent, entry.at];
    } else if (!lists.length && entry.kind === "claude" && /obs-checklist/i.test(entry.text)) {
      for (const part of partsOf(entry.text)) {
        if (!("block" in part) || part.block.kind !== "checklist") continue;
        const list = updates.forList(part.block, recent);
        const tasks: Todo[] = [];
        for (const item of list.items) {
          if (item.state === "skipped") continue;
          const active = recent?.some((t) => t.content === item.text && t.status === "in_progress");
          tasks.push({ content: item.text, status: item.state === "done" ? "completed" : active ? "in_progress" : "pending" });
        }
        lists.push({ title: list.title || "Checklist", tasks, at: entry.at });
      }
    }
    if (lists.length && (!currentTurn || recent)) break;
  }
  if (live?.length) {
    const named = new Set(lists.flatMap((list) => list.tasks.map((t) => t.content)));
    const extra = live.filter((t) => !named.has(t.content));
    if (extra.length) lists.push({ title: "Current turn", tasks: extra, at: liveAt });
  }
  return lists.filter((list) => list.tasks.length);
}
