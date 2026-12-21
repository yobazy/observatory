// What's done to a piece of work's one row is done to all of it (S161):
// archiving it puts the builder and its reviews away together, with one Undo.
// A review opened by itself is archived by itself.
import { request } from "./client";
import { itemOf } from "./itemsNow";
import { afterClosing } from "./recentThreads";
import { flash, getState, setState } from "./store";
import type { Agent } from "./types";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The threads a row stands for: all of its item's when it's the one the item
 *  is titled by, put away or not as it is; else just that thread. */
export function wholeOf(a: Agent): Agent[] {
  const item = itemOf(getState(), a);
  return item.lead.id === a.id ? item.threads.filter((t) => t.archived === a.archived) : [a];
}

/** Several rows' threads, each once. */
export const wholeOfAll = (agents: readonly Agent[]): Agent[] => [...new Map(agents.flatMap(wholeOf).map((a) => [a.id, a])).values()];

const openId = () => {
  const sel = getState().selectedSession;
  return sel && "Agent" in sel ? sel.Agent : null;
};

/** On to the next row, once the open thread was put away: never another
 *  thread of the work that just went, and the thread that row opens. */
export function moveOn() {
  const s = getState();
  const open = openId();
  const gone = open && s.agents[open] ? itemOf(s, { ...s.agents[open], archived: true }).threads.map((t) => t.id) : [];
  const next = afterClosing(s, gone);
  const to = next.selectedSession && "Agent" in next.selectedSession ? s.agents[next.selectedSession.Agent] : null;
  setState(to ? { ...next, selectedSession: { Agent: itemOf(s, to).opens.id } } : next);
}

/** Archive what `agent`'s row stands for, and offer Undo. `verb` is what the
 *  notice says was done. */
export async function archiveItem(agent: Agent, verb = "Archived"): Promise<void> {
  const all = wholeOf(agent);
  const open = openId();
  const failed = (await Promise.allSettled(all.map((t) => request("ArchiveAgent", { id: t.id })))).find((r) => r.status === "rejected");
  if (failed) return flash(`Couldn't archive ${agent.name}: ${errText((failed as PromiseRejectedResult).reason)}`);
  if (open && open === openId() && all.some((t) => t.id === open)) moveOn();
  const reviews = all.length - 1;
  flash(`${verb} ${agent.name}${reviews ? ` and its ${reviews === 1 ? "review" : `${reviews} reviews`}` : ""}`, 6000, {
    label: "Undo",
    run: () => void Promise.allSettled(all.map((t) => request("UnarchiveAgent", { id: t.id }))),
  });
}
