// Taps on a thread's latest card waiting to go (S80), one per decision, and
// what this phone last sent each thread's card, so the card shows your
// answer until its log has it. Kept per machine and thread (`hostId/agentId`,
// draftKey) while the app runs; the reader, the lead's chat and Home's rows
// share them.
import { useSyncExternalStore } from "react";
import { readCard, type Card } from "@shared/nebula/replycard";
import type { Agent } from "@shared/nebula/types";
import { liveReply, replyFor, sameAsks, togglePick, type Picks, type Skip } from "./replyCards";
import { conn } from "./client";
import { track, where } from "@/metrics/track";

export interface Taps {
  /** The reply the taps are on. */
  n: number;
  picks: Picks;
}

export interface Sent {
  n: number;
  picks: Picks;
  /** What a quick button sent ("Go ahead"), when it wasn't letters. */
  said?: string;
}

const taps = new Map<string, Taps>();
const sent = new Map<string, Sent>();
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const tapsOf = (agentId: string): Taps | null => taps.get(agentId) ?? null;
export const sentOf = (agentId: string): Sent | null => sent.get(agentId) ?? null;

export const useTaps = (agentId: string) => useSyncExternalStore(listen, () => tapsOf(agentId), () => tapsOf(agentId));
export const useSent = (agentId: string) => useSyncExternalStore(listen, () => sentOf(agentId), () => sentOf(agentId));

/** Tap `letter` on decision `ask` of reply `n`. Taps on an older reply go.
 *  `agentId` here and below is the thread's key, `hostId/agentId`. */
export function pick(agentId: string, n: number, ask: number, letter: string) {
  const cur = taps.get(agentId);
  track("action", "card.option", { from: where() ?? undefined }, agentId.split("/")[0]);
  setTaps(agentId, n, togglePick(cur?.n === n ? cur.picks : {}, ask, letter));
}

export function setTaps(agentId: string, n: number, picks: Picks) {
  if (Object.keys(picks).length) taps.set(agentId, { n, picks });
  else taps.delete(agentId);
  changed();
}

export function clearTaps(agentId: string) {
  if (taps.delete(agentId)) changed();
}

/** Send `picks` (and `note`) as one reply to the card at `n`, through
 *  `deliver` (the reader's reply, or the lead's outbox). The thread is read
 *  again first: if it has said more, or the card's decisions changed, nothing
 *  goes and you pick again, as on the desktop. */
export async function sendPicks(
  hostId: string,
  agent: Agent,
  at: { n: number; card: Card },
  picks: Picks,
  note: string,
  deliver: (text: string) => Promise<unknown>,
  skip?: Skip,
) {
  const key = `${hostId}/${agent.id}`;
  const t = await conn(hostId)
    .readTranscript(agent, null)
    .catch(() => null);
  if (t) {
    const stale = (why: string) => track("action", "card.send", { ok: false, step: why, from: where() ?? undefined }, hostId);
    if (liveReply(t.entries, skip) !== at.n) {
      stale("said_more");
      throw new Error(`${agent.name} has said more since. Read it and pick again.`);
    }
    const now = t.entries.find((e) => e.n === at.n);
    if (now && !sameAsks(at.card, readCard(now.text), picks)) {
      stale("changed");
      clearTaps(key);
      throw new Error("That reply's decisions changed. Pick again.");
    }
  }
  await deliver(replyFor(picks, note));
  track("action", "card.send", { ok: true, c: Object.keys(picks).length, kind: note.trim() ? "note" : undefined, from: where() ?? undefined }, hostId);
  sent.set(key, { n: at.n, picks });
  taps.delete(key);
  changed();
}

/** Send a quick answer ("Go ahead") to the card at `n`. */
export async function sendQuick(hostId: string, agent: Agent, n: number, text: string, deliver: (text: string) => Promise<unknown>) {
  await deliver(text);
  // Go ahead or Yes from Home's row is its own workflow.
  const from = where();
  track("action", from === "home" ? "home.quick" : "card.quick", { ok: true, from: from ?? undefined }, hostId);
  const key = `${hostId}/${agent.id}`;
  sent.set(key, { n, picks: {}, said: text });
  taps.delete(key);
  changed();
}
