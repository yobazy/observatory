// Which waiting prompt the panel over an open thread shows
// (WaitingPanel.tsx): another thread's, one at a time. Pure, so its tests run
// under Node.
import type { Agent } from "./types";

type Asks = Pick<Agent, "id" | "status_changed_at">;

/** One prompt, by its thread and when it stopped, so a later one of the same
 *  thread's is another. */
export const promptId = (a: Asks) => `${a.id}:${a.status_changed_at}`;

/** The prompt to show and the ones after it, from `waiting` in its order.
 *  `up` is the one shown now: it stays while it waits, whatever comes in
 *  ahead of it, so a press never lands on another. Threads already on screen
 *  (`seen`) show their own, and what was put aside (`aside`) stays in the Inbox. */
export function askUp<A extends Asks>(waiting: A[], seen: ReadonlySet<string>, aside: ReadonlySet<string>, up: string | null): { now: A | null; next: A[] } {
  const all = waiting.filter((a) => !seen.has(a.id) && !aside.has(promptId(a)));
  const now = all.find((a) => promptId(a) === up) ?? all[0] ?? null;
  return { now, next: all.filter((a) => a !== now) };
}
