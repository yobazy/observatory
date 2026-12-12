// What you say to a lead while it's busy (S77), kept on the phone and sent
// when its turn ends, as the desktop's chat queues it (enqueue(), queue.ts).
// A lead at rest gets it at once (woken first when it's asleep); one that's
// working, starting up or waiting on a prompt in its terminal gets it once
// it's at rest, everything waiting joined into one message. A turn its log
// says has ended counts as rest though nebula still says running (its
// subagents are out), as the desktop's queue has it (heldAtPrompt()). Kept
// while the app runs; the chat shows what's waiting. Keyed by
// `hostId/agentId`: each machine has its own leads (S75).
import { useSyncExternalStore } from "react";
import type { Agent } from "@shared/nebula/types";
import { heldAtPrompt } from "@shared/nebula/transcript";
import { reply } from "./screen";
import { getApp, liveOf, subscribe } from "./store";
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
const keyOf = (hostId: string, agentId: string) => `${hostId}/${agentId}`;
const split = (key: string) => {
  const i = key.indexOf("/");
  return { hostId: key.slice(0, i), agentId: key.slice(i + 1) };
};

/** Whether a message typed now would land as a new turn: not while it works
 *  on one, starts up, or sits on a prompt that typing would answer. */
export const atRest = (hostId: string, a: Pick<Agent, "id" | "status" | "archived" | "status_changed_at">) =>
  !a.archived &&
  a.status !== "fresh" &&
  a.status !== "needs_feedback" &&
  (a.status !== "running" || heldAtPrompt(a, ended.get(keyOf(hostId, a.id)), sentAt.get(keyOf(hostId, a.id)) ?? 0));

/** Its log says its turn ended at `at` (ms): what's waiting may go. */
export function noteTurnEnded(hostId: string, agentId: string, at: number | null | undefined) {
  const key = keyOf(hostId, agentId);
  if (!at || ended.get(key) === at) return;
  ended.set(key, at);
  if (queues.size) void flush();
}

/** What's waiting for `agentId`. */
export const waitingFor = (hostId: string, agentId: string) => queues.get(keyOf(hostId, agentId)) ?? EMPTY;

export function useOutbox(hostId: string, agentId: string): string[] {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => waitingFor(hostId, agentId),
    () => waitingFor(hostId, agentId),
  );
}

/** Send `text` to the lead now, or keep it for the end of its turn. */
export async function sendToLead(hostId: string, agent: Agent, text: string): Promise<"sent" | "queued"> {
  const key = keyOf(hostId, agent.id);
  const live = liveOf(getApp(), hostId).world.agents[agent.id] ?? agent;
  if (atRest(hostId, live) && !waitingFor(hostId, agent.id).length && !sending.has(key)) {
    sending.add(key);
    try {
      sentAt.set(key, Date.now());
      await reply(hostId, live, text);
      return "sent";
    } finally {
      sending.delete(key);
    }
  }
  queues.set(key, [...waitingFor(hostId, agent.id), text]);
  changed();
  watch();
  return "queued";
}

/** Send what's waiting for each lead now at rest. Exported for the tests. */
export async function flush() {
  for (const [key, texts] of [...queues]) {
    const { hostId, agentId } = split(key);
    const a = liveOf(getApp(), hostId).world.agents[agentId];
    if (!a || a.archived) {
      queues.delete(key);
      changed();
      continue;
    }
    if (!atRest(hostId, a) || sending.has(key) || !texts.length) continue;
    sending.add(key);
    queues.delete(key);
    changed();
    try {
      sentAt.set(key, Date.now());
      await reply(hostId, a, texts.join("\n\n"));
    } catch (e) {
      // Back in front of anything said since, to try at its next rest.
      queues.set(key, [...texts, ...waitingFor(hostId, agentId)]);
      changed();
      toast(`Couldn't send to ${a.name}: ${errText(e)}`);
    } finally {
      sending.delete(key);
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
