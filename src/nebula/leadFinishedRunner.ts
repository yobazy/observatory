// leadFinished.ts wired to the app: reads a Codex thread's log before its
// lead hears it finished, and holds the event while its turn goes on.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import type { LeadEvent } from "./lead";
import { finishedNews, type LoggedTurn } from "./leadFinished";
import { allLanded } from "./landed";
import { getState } from "./store";
import type { Agent } from "./types";

/** The last turn told as finished, by session. */
const told = new Map<string, number>();
const KEY = "observatory.heldFinishes";
/** Events held until their turn ends, by thread. Kept over a restart: the
 *  thread shows finished by then, so nothing would raise them again. */
const held = new Map<string, LeadEvent>(loadHeld());

function loadHeld(): [string, LeadEvent][] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((e) => e && typeof e.threadId === "string" && typeof e.leadId === "string").map((e) => [e.threadId, e]) : [];
  } catch {
    return [];
  }
}

function hold(id: string, e: LeadEvent | null) {
  if (e ? held.get(id) === e : !held.has(id)) return;
  if (e) held.set(id, e);
  else held.delete(id);
  try {
    localStorage.setItem(KEY, JSON.stringify([...held.values()]));
  } catch {
    // Without storage they last until the app quits.
  }
}

async function loggedTurn(a: Agent): Promise<LoggedTurn | null> {
  if (isPreview() || a.kind !== "codex" || !a.session_id) return null;
  const turn = await invoke<LoggedTurn | null>("thread_turn", { session: a.session_id, kind: a.kind }).catch(() => null);
  // A CLI that's gone never writes its turn's end: the turn is over.
  return turn && !a.alive ? { ...turn, open: turn.open == null ? turn.open : false } : turn;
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
      hold(e.threadId, news === "wait" ? e : null);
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
 *  event of its own. One on a machine that isn't in yet waits for it. */
export function heldFinishes(now = Date.now()): LeadEvent[] {
  if (!held.size || now - lookedAt < LOOK_MS) return [];
  lookedAt = now;
  const s = getState();
  for (const id of [...held.keys()]) {
    const a = s.agents[id];
    if (a ? a.archived || !["finished", "disconnected"].includes(a.status) : allLanded(s)) hold(id, null);
  }
  return [...held.values()].filter((e) => s.agents[e.threadId]?.status === "finished");
}
