// leadFinished.ts wired to the app: reads a Codex thread's log before its
// lead hears it finished, and holds the event while its turn goes on.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import type { LeadEvent } from "./lead";
import { finishedNews, type LoggedTurn } from "./leadFinished";
import { getState } from "./store";
import type { Agent } from "./types";

/** The last turn told as finished, by session. */
const told = new Map<string, number>();
/** Events held until their turn ends, by thread. */
const held = new Map<string, LeadEvent>();

async function loggedTurn(a: Agent): Promise<LoggedTurn | null> {
  if (isPreview() || a.kind !== "codex" || !a.session_id) return null;
  return invoke<LoggedTurn | null>("thread_turn", { session: a.session_id, kind: a.kind }).catch(() => null);
}

/** Whether a thread's own log says its turn is still going. */
export const stillOpen = async (a: Agent | undefined): Promise<boolean> => !!a && (await loggedTurn(a))?.open === true;

/** `events` without the `finished` ones whose turn hasn't ended, which are
 *  held, or was told already. */
export async function reallyFinished(events: LeadEvent[]): Promise<LeadEvent[]> {
  const keep = await Promise.all(
    events.map(async (e) => {
      const a = getState().agents[e.threadId];
      if (e.kind !== "finished" || !a?.session_id) return true;
      const turn = await loggedTurn(a);
      const news = finishedNews(turn, told.get(a.session_id));
      if (news === "wait") held.set(e.threadId, e);
      else held.delete(e.threadId);
      if (news === "tell" && turn) told.set(a.session_id, turn.number);
      return news === "tell";
    }),
  );
  return events.filter((_, i) => keep[i]);
}

const LOOK_MS = 5_000;
let lookedAt = 0;

/** The held events to look at again, every few seconds. One whose thread
 *  works again by its status, or is gone, is let go: its next finish is an
 *  event of its own. */
export function heldFinishes(now = Date.now()): LeadEvent[] {
  if (!held.size || now - lookedAt < LOOK_MS) return [];
  lookedAt = now;
  const { agents } = getState();
  for (const id of held.keys()) if (!agents[id] || agents[id].archived || agents[id].status !== "finished") held.delete(id);
  return [...held.values()];
}
