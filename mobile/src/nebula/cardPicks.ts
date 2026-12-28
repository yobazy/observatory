// Taps on a thread's latest card waiting to go (S80), one per decision, and
// what this phone last sent each thread's card, so the card shows your
// answer until its log has it. Kept per machine and thread (`hostId/agentId`,
// draftKey) while the app runs; the reader, the lead's chat and Home's rows
// share them.
import { useSyncExternalStore } from "react";
import { readCard, type Card } from "@shared/nebula/replycard";
import type { Agent } from "@shared/nebula/types";
import { liveReply, picksLine, replyFor, sameAsks, togglePick, type Picks, type Skip } from "./replyCards";
import { outboxOf, type Deliver, type OutItem } from "./outbox";
import { alongWith, blocksId, NOTHING, sameBlocks, type Along } from "./replyBlocks";
import { conn } from "./conns";
import type { HostClient } from "./hostClient";
import { getApp, liveOf } from "./store";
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
  /** The message whole, for what its forms and lists were answered with. */
  text?: string;
}

const taps = new Map<string, Taps>();
const sent = new Map<string, Sent>();
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const tapsOf = (agentId: string): Taps | null => taps.get(agentId) ?? null;
export const sentOf = (agentId: string): Sent | null => sent.get(agentId) ?? null;

/** This phone already answers reply `n` of the thread: it's on its way,
 *  sent, or Not sent (waiting on Retry or Edit). A second answer would be
 *  a second message. */
export function answering(hostId: string, agentId: string, n: number): boolean {
  return outboxOf(hostId, agentId).some((i) => i.card === n) || sentOf(`${hostId}/${agentId}`)?.n === n;
}

/** The message answering reply `n`, on its way or Not sent (waiting on Retry
 *  or Edit): what you'd put in the reply is in it, and goes with it or not
 *  at all, so it isn't offered a second time. */
export const answerFor = (hostId: string, agentId: string, n: number): OutItem | null => outboxOf(hostId, agentId).find((i) => i.card === n) ?? null;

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

/** Read the thread again before an answer to its card goes: throws when it
 *  has said more since, or what the answer is to isn't as it was. */
async function stillAsks(
  hostId: string,
  agent: Agent,
  at: { n: number; card: Card },
  o: { picks: Picks; /** What was put in its forms and lists goes too. */ blocks: boolean; /** The answer is to the reply as a whole ("Go ahead"). */ whole?: boolean; skip?: Skip; from?: string; onChanged?(): void },
): Promise<void> {
  // From the card on: whether anything came after it, without the whole
  // transcript (which a busy link to its machine is slow to bring).
  let t: Awaited<ReturnType<HostClient["readTranscript"]>>;
  try {
    t = await conn(hostId).readTranscript(agent, at.n);
  } catch (e) {
    // Lost with the connection: the outbox checks again once it's back.
    if (liveOf(getApp(), hostId).socket !== "up") throw e;
    // Its machine can't read it (an older Observatory without the
    // command): sent unchecked, as a thread with no log is.
    return;
  }
  if (!t) return;
  const stale = (why: string) => track("action", "card.send", { ok: false, step: why, from: o.from }, hostId);
  if (liveReply(t.entries, o.skip) !== at.n) {
    stale("said_more");
    throw new Error(`${agent.name} has said more since. Read it and ${o.whole ? "answer" : "pick"} again.`);
  }
  const now = t.entries.find((e) => e.n === at.n);
  const card = now ? readCard(now.text) : null;
  if (card && (!sameAsks(at.card, card, o.picks) || (o.blocks && !sameBlocks(at.card, card)) || (o.whole && !sameWhole(at.card, card)))) {
    stale("changed");
    o.onChanged?.();
    throw new Error(o.whole ? "What it asks changed. Read it and answer again." : "That reply's decisions changed. Pick again.");
  }
}

/** The same question, for an answer that names none: by what the reply itself
 *  says, since a card on Decisions also has what an earlier one said of it. */
const sameWhole = (was: Card, now: Card) => was.headline === now.headline && was.asksNote === now.asksNote && was.asks.length === now.asks.length && sameAsks(was, now, Object.fromEntries(was.asks.map((a) => [a.n, ""])));

/** Send `picks` (and `note`) as one reply to the card at `n`, through
 *  `deliver` (the reader's outbox, or the lead's). It's taken at the tap
 *  (S84): the taps go, the card shows them as answered and the message is
 *  on its way. Before a key goes the thread is read again: if it has said
 *  more, or the card's decisions changed, nothing goes and the message says
 *  Not sent; Edit puts the note and the picks back, as on the desktop. */
export function sendPicks(
  hostId: string,
  agent: Agent,
  at: { n: number; card: Card },
  picks: Picks,
  note: string,
  deliver: Deliver,
  skip?: Skip,
  onSent?: () => void,
  /** What goes along from its forms and lists. */
  along: Along = NOTHING,
): OutItem {
  const key = `${hostId}/${agent.id}`;
  const from = where() ?? undefined;
  let changedUnder = false;
  const check = () => stillAsks(hostId, agent, at, { picks, blocks: !!along.text, skip, from, onChanged: () => void (changedUnder = true) });
  const text = [replyFor(picks, note), along.text].filter(Boolean).join("\n\n");
  noteCardSent(key, { n: at.n, picks, text });
  return deliver(text, {
    after: at.n,
    card: at.n,
    label: [picksLine(picks), ...along.names].filter(Boolean).join(" · "),
    draft: note.trim(),
    check,
    onSent: () => {
      track("action", "card.send", { ok: true, c: Object.keys(picks).length, kind: note.trim() ? "note" : undefined, from }, hostId);
      onSent?.();
    },
    onFail: () => unsend(key, at.n),
    onEdit: () => {
      // Edit after Not sent, or Cancel: the card takes taps again, with these.
      unsend(key, at.n);
      if (!changedUnder) setTaps(key, at.n, picks);
    },
  });
}

/** What you've ticked goes with a quick answer too, unless a message that
 *  didn't go has it. */
export const alongQuick = (hostId: string, agent: Agent, at: { n: number; card: Card }): Along =>
  answering(hostId, agent.id, at.n) ? NOTHING : alongWith(blocksId(hostId, agent, at.n), at.card, "");

/** Send a quick answer ("Go ahead") to the card at `at`, taken at the tap,
 *  with what you've ticked in it: answered, it takes no other. Checked as
 *  picks are: "Go ahead" is to what you read. */
export function sendQuick(hostId: string, agent: Agent, at: { n: number; card: Card }, words: string, deliver: Deliver, onSent?: () => void, skip?: Skip): OutItem {
  const { n } = at;
  const along = alongQuick(hostId, agent, at);
  const text = [words, along.text].filter(Boolean).join("\n\n");
  // Go ahead or Yes from Home's row is its own workflow.
  const from = where();
  const key = `${hostId}/${agent.id}`;
  sent.set(key, { n, picks: {}, said: words, text });
  taps.delete(key);
  changed();
  return deliver(text, {
    after: n,
    card: n,
    label: [words, ...along.names].join(" · "),
    via: from === "home" ? "home" : undefined,
    check: () => stillAsks(hostId, agent, at, { picks: {}, blocks: !!along.text, whole: true, skip, from: from ?? undefined }),
    onSent: () => {
      track("action", from === "home" ? "home.quick" : "card.quick", { ok: true, from: from ?? undefined }, hostId);
      onSent?.();
    },
    onFail: () => unsend(key, n),
    onEdit: () => unsend(key, n),
  });
}

/** An answer to the card at `n` is on its way: its taps go with it. */
export function noteCardSent(key: string, it: Sent) {
  sent.set(key, it);
  taps.delete(key);
  changed();
}

/** It didn't go: the card takes taps again. */
export function unsend(key: string, n: number) {
  if (sent.get(key)?.n !== n) return;
  sent.delete(key);
  changed();
}
