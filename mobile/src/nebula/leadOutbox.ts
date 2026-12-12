// What you say to a lead while it's busy (S77), kept on the phone and sent
// when its turn ends, as the desktop's chat queues it (enqueue(), queue.ts).
// A lead at rest gets it at once (woken first when it's asleep); one that's
// working, starting up or waiting on a prompt in its terminal gets it once
// it's at rest, everything waiting joined into one message. A turn its log
// says has ended counts as rest though nebula still says running (its
// subagents are out), as the desktop's queue has it (heldAtPrompt()). Kept
// while the app runs; the chat shows what's waiting.
import { useSyncExternalStore } from "react";
import type { Agent } from "@shared/nebula/types";
import { heldAtPrompt } from "@shared/nebula/transcript";
import { reply } from "./screen";
import { getApp, subscribe } from "./store";
import { errText } from "./client";
import { toast } from "./toast";

const queues = new Map<string, string[]>();
const sending = new Set<string>();
/** When each lead's log last said its turn ended (ms), and when the phone last sent it something. */
const ended = new Map<string, number>();
const sentAt = new Map<string, number>();
const subs = new Set<() => void>();
const EMPTY: string[] = [];
let watching = false;

const changed = () => subs.forEach((f) => f());

/** Whether a message typed now would land as a new turn: not while it works
 *  on one, starts up, or sits on a prompt that typing would answer. */
export const atRest = (a: Pick<Agent, "id" | "status" | "archived" | "status_changed_at">) =>
  !a.archived && a.status !== "fresh" && a.status !== "needs_feedback" && (a.status !== "running" || heldAtPrompt(a, ended.get(a.id), sentAt.get(a.id) ?? 0));

/** Its log says its turn ended at `at` (ms): what's waiting may go. */
export function noteTurnEnded(agentId: string, at: number | null | undefined) {
  if (!at || ended.get(agentId) === at) return;
  ended.set(agentId, at);
  if (queues.size) void flush();
}

/** What's waiting for `agentId`. */
export const waitingFor = (agentId: string) => queues.get(agentId) ?? EMPTY;

export function useOutbox(agentId: string): string[] {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => waitingFor(agentId),
    () => waitingFor(agentId),
  );
}

/** Send `text` to the lead now, or keep it for the end of its turn. */
export async function sendToLead(agent: Agent, text: string): Promise<"sent" | "queued"> {
  const live = getApp().world.agents[agent.id] ?? agent;
  if (atRest(live) && !waitingFor(agent.id).length && !sending.has(agent.id)) {
    sending.add(agent.id);
    try {
      sentAt.set(agent.id, Date.now());
      await reply(live, text);
      return "sent";
    } finally {
      sending.delete(agent.id);
    }
  }
  queues.set(agent.id, [...waitingFor(agent.id), text]);
  changed();
  watch();
  return "queued";
}

/** Send what's waiting for each lead now at rest. Exported for the tests. */
export async function flush() {
  for (const [id, texts] of [...queues]) {
    const a = getApp().world.agents[id];
    if (!a || a.archived) {
      queues.delete(id);
      changed();
      continue;
    }
    if (!atRest(a) || sending.has(id) || !texts.length) continue;
    sending.add(id);
    queues.delete(id);
    changed();
    try {
      sentAt.set(id, Date.now());
      await reply(a, texts.join("\n\n"));
    } catch (e) {
      // Back in front of anything said since, to try at its next rest.
      queues.set(id, [...texts, ...waitingFor(id)]);
      changed();
      toast(`Couldn't send to ${a.name}: ${errText(e)}`);
    } finally {
      sending.delete(id);
    }
  }
}

function watch() {
  if (watching) return;
  watching = true;
  subscribe(() => {
    if (queues.size) void flush();
  });
}
