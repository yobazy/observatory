// What's done to a piece of work's one row is done to all of it (S161):
// archiving it puts the builder and its reviews away together, with one Undo.
// A review opened by itself is archived by itself.
import { isPreview, request } from "./client";
import { itemOf } from "./itemsNow";
import { mainOnly } from "./mainOnly";
import { OWN_THREAD } from "./ownThread";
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

/** What in `agent`'s row, besides itself, archiving would cut short: a review
 *  at work, or one that wants something of you. Null when nothing is. */
export function busyIn(agent: Agent): string | null {
  const rest = wholeOf(agent).filter((t) => t.id !== agent.id && !t.archived);
  if (!rest.length) return null;
  const wants = itemOf(getState(), agent).asks.some((a) => a.ask !== "unread" && a.thread.id !== agent.id);
  if (wants) return "its review wants something of you";
  return rest.some((t) => t.status === "running" || t.status === "fresh") ? "its review is still at work" : null;
}

/** Several rows' threads, each once. */
export const wholeOfAll = (agents: readonly Agent[]): Agent[] => [...new Map(agents.flatMap(wholeOf).map((a) => [a.id, a])).values()];

const openId = () => {
  const sel = getState().selectedSession;
  return sel && "Agent" in sel ? sel.Agent : null;
};

/** On to the next row, once the open thread was put away: never another
 *  thread of the work that just went, and the thread that row opens. A
 *  thread's own window has no next: it closes. */
export function moveOn() {
  if (OWN_THREAD) return;
  const s = getState();
  const open = openId();
  const gone = open && s.agents[open] ? itemOf(s, { ...s.agents[open], archived: true }).threads.map((t) => t.id) : [];
  const next = afterClosing(s, gone);
  const to = next.selectedSession && "Agent" in next.selectedSession ? s.agents[next.selectedSession.Agent] : null;
  setState(to ? { ...next, selectedSession: { Agent: itemOf(s, to).opens.id } } : next);
}

/** Archived from its own window, which closes with it: the main one does it,
 *  so Undo is there after, and it moves on only if it has the thread open. */
const archiveFromWindow = mainOnly(
  "archive",
  (id: string, verb: string) => {
    const a = getState().agents[id];
    if (a) void archiveItem(a, verb, true);
  },
  true,
);

/** Archive what `agent`'s row stands for, and offer Undo; asks first when a
 *  review in it is at work or wants you (busyIn), unless `anyway`. `verb` is what the
 *  notice says was done. */
export async function archiveItem(agent: Agent, verb = "Archived", anyway = false): Promise<void> {
  const busy = anyway ? null : busyIn(agent);
  if (busy) return flash(`${agent.name} stays: ${busy}`, 8000, { label: "Archive anyway", run: () => void archiveItem(getState().agents[agent.id] ?? agent, verb, true) });
  if (OWN_THREAD && !isPreview()) return archiveFromWindow(agent.id, verb);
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
