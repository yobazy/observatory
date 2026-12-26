// The queued prompts themselves (queue.ts sends them): in the store, kept in
// localStorage across launches, and passed between the main window and a
// thread's own.
import { closedEditors, mergeQueue } from "./queueMerge";
import { getState, setState } from "./store";

export interface Queued {
  id: string;
  text: string;
  at: number;
  /** Held until its subagents finish too, not just its turn: for a batch's
   *  next step. Anything you write goes in when the turn ends, as the
   *  terminal takes it, background agents or not. */
  afterAgents?: true;
  /** Held until then (ms) too: a "continue" for when a usage limit resets. */
  notBefore?: number;
  /** Held while its usage limit is used up, though its menu is closed: a
   *  lead's. What you write yourself goes then, `/model` above all. */
  room?: true;
  /** The lead whose nudge or answer it is, or the review that failed,
   *  or its branch's checkout (reviewFailedRunner.ts): told of if its thread doesn't take it. */
  from?: string;
  /** That lead has been told so. */
  said?: true;
  /** How often it was sent to a thread that closed before starting on it. */
  sent?: number;
  /** Being typed in now, after the turn ended: it can't move or change. */
  sending?: true;
  /** The window it's open to edit in (its label): it waits, and the queue
   *  behind it. */
  editing?: string;
}

const KEY = "observatory.queue";

export function load(): Record<string, Queued[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    // What a message was going through when the app went is over.
    const out: Record<string, Queued[]> = {};
    for (const [id, items] of Object.entries(raw as Record<string, Queued[]>))
      if (Array.isArray(items)) out[id] = items.map(({ sending: _s, editing: _e, ...q }) => q);
    return out;
  } catch {
    return {};
  }
}

export function save(queue: Record<string, Queued[]>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(queue));
  } catch {
    // Without storage the queue lasts until the app quits.
  }
}

/** One thread's queue changed in its own window. */
export interface QueueChange {
  agent: string;
  before: Queued[];
  after: Queued[];
}
let tellChange: ((c: QueueChange) => void) | null = null;
let tellTyped: ((agentId: string) => void) | null = null;
/** You, or this app, typed into a thread. */
export const typedIn = (agentId: string) => tellTyped?.(agentId);

/** In a thread's own window: hear its changes to the queue, and its typing,
 *  for the main window, whose queue it is (threadWindows.ts). */
export function onQueueChange(fn: typeof tellChange): () => void {
  tellChange = fn;
  return () => void (tellChange = null);
}
export function onThreadTyped(fn: typeof tellTyped): () => void {
  tellTyped = fn;
  return () => void (tellTyped = null);
}

/** In the main window: a change made in a thread's own window. */
export function adoptQueueChange({ agent, before, after }: QueueChange) {
  write(agent, mergeQueue(getState().queue[agent] ?? [], before, after));
}

/** In the main window: a thread's window went, with what it had open to edit. */
export function windowClosed(label: string) {
  const queue = closedEditors(getState().queue, label);
  if (!queue) return;
  setState({ queue });
  save(queue);
}

export function write(agentId: string, items: Queued[]) {
  tellChange?.({ agent: agentId, before: getState().queue[agentId] ?? [], after: items });
  setState((s) => {
    const queue = { ...s.queue };
    if (items.length) queue[agentId] = items;
    else delete queue[agentId];
    save(queue);
    return { queue };
  });
}
