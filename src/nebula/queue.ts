// Queued follow-ups: prompts that wait for an agent's turn to end and are
// typed in as soon as it does ("then run the tests", "then commit"). The
// daemon has no queue of its own, so this app is what sends them: kept in
// localStorage across launches, and sent only while the app is open. One is
// sent once its thread has started on it, and goes back if it closed first
// (queueLanding.ts).
import { allLanded } from "./landed";
import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { createAgent, defaultKind, followUp, stopTurn, takerFor } from "./actions";
import { isPreview, onAgentStatus, readSettings, sendInput } from "./client";
import { claudeAsk } from "./claudeAsk.ts";
import { findQuestion, readScreen } from "./screen";
import { trackedCommand } from "./command";
import { healthOf } from "./healthLoad";
import { invokeOn } from "./hubs";
import { HeldAtLimit, limitHolds, triesNow } from "./limitGate";
import { beforeEnter, clearLimitMenu, limitMenuUp } from "./limitMenu";
import { wentOnFrom } from "./limits";
import * as gate from "./queuegate";
import { WINDOW_LABEL } from "./ownThread";
import { fateOf, isCommand, Landing, MOST_SENDS, startsTurn, Wakes } from "./queueLanding.ts";
import { load, save, typedIn, write, type Queued } from "./queueStore";
import { moveQueued } from "./steer";
import { changeIn } from "./stripMenus";
import { endRun, startRun } from "./shellruns";
import { NotNow } from "./sendClaims";
import { flash, getState, setState } from "./store";
import { tellSaid } from "./ownWords.ts";
import { isReport, promptKeys } from "./typed";
import { track } from "./metricsDesktop";
import type { Agent } from "./types";
import { inWindow } from "./windowsOpen";
import { IS_HAND } from "../web/platform";

export type { Queued, QueueChange } from "./queueStore";
export { adoptQueueChange, onQueueChange, onThreadTyped, windowClosed } from "./queueStore";

export const isIdle = gate.isIdle;

/** Agents a prompt is being typed into, and when this app last typed one
 *  into each: until the agent reports a status change after that, it's
 *  still "finished" only because the daemon hasn't said it's running yet. */
const sending = new Map<string, number>();
const lastSent = new Map<string, number>();
/** When you last typed into each agent's terminal (`noteTyped`). */
const lastTyped = new Map<string, number>();
/** When this app sent each queued prompt, by id, so one gone from the queue
 *  can be told apart from one taken back. */
const sentAt = new Map<string, number>();

/** Prompts typed or being typed, until their threads start on them. */
const landing = new Landing<Queued>();
const wakes = new Wakes();
/** The thread being woken: one at a time, for a machine short of memory. */
let waking: { at: number } | null = null;

let untaken: (agent: Agent, item: Queued, why: string) => void = () => {};
/** Called once for a lead's message its thread didn't take, with why. */
export function onUntaken(fn: typeof untaken) {
  untaken = fn;
}

/** Put `item` back at the head of its queue, and tell its lead why, once. */
function putBack(agent: Agent, item: Queued, why: string | null) {
  sentAt.delete(item.id);
  const tells = !!why && !!item.from && !item.said;
  write(agent.id, [tells ? { ...item, said: true } : item, ...(getState().queue[agent.id] ?? [])]);
  if (tells) untaken(agent, item, why);
}

/** Look at each prompt typed: in, back in its queue, or not taken. */
function lookAtTyped() {
  for (const g of landing.list()) {
    const a = getState().agents[g.agent];
    if (!a && !allLanded(getState())) continue;
    const fate = fateOf(g, a);
    if (fate === "going") continue;
    landing.end(g.item.id);
    if (fate !== "back") wakes.clear(g.agent);
    if (fate === "back" && a) {
      const sent = (g.item.sent ?? 0) + 1;
      lastSent.delete(a.id);
      // Once is a thread put to sleep just then; again is one that can't stay up.
      if (sent > 1) wakes.fail(a.id);
      if (sent < MOST_SENDS) putBack(a, { ...g.item, sent }, null);
      else {
        const why = `its session closed ${MOST_SENDS} times before starting on it, so it isn't tried again`;
        flash(`${a.name} didn't take a message: ${why}`);
        if (g.item.from) untaken(a, g.item, why);
      }
    } else if (fate === "silent" && a && g.item.from && (a.kind === "claude" || a.kind === "codex"))
      untaken(a, g.item, "it was typed in, but no turn has started since. Check on the thread before you send it again");
  }
}

/** Why a message queued for `agentId` waits though the thread isn't at work:
 *  it's asleep, and others go first. Null when it goes as its turn ends. */
export function asleepWith(agentId: string): string | null {
  const a = getState().agents[agentId];
  const items = getState().queue[agentId] ?? [];
  // Opening it isn't enough: only a new turn makes it other than stopped.
  if (a?.status === "terminated") return "the thread stopped with an error, so it waits until the user writes to the thread";
  if (!a || a.alive || !isIdle(a)) return null;
  const ahead = items.length - 1;
  const asleep = ahead > 0 ? `the thread is asleep with ${ahead} earlier ${ahead === 1 ? "message" : "messages"} waiting` : "the thread is asleep";
  const next = nextOf(a, items);
  if (next && !gate.due(next, Date.now())) return `${asleep}, the first of them held until ${new Date(next.notBefore!).toISOString().slice(0, 16)}Z`;
  if (next?.editing) return `${asleep}, the first of them open to edit`;
  if (!wakes.due(agentId)) return `${asleep}; it didn't start when last tried, and Observatory tries again by itself`;
  return `${asleep}; Observatory is starting it, and tells you if it doesn't start`;
}

/** The threads a message of `leadId`'s waits for, or is on its way into. */
export function waitingFrom(leadId: string): Agent[] {
  const s = getState();
  const going = landing.list().flatMap((g) => (g.item.from === leadId ? [g.agent] : []));
  const queued = Object.keys(s.queue).filter((id) => s.queue[id].some((q) => q.from === leadId));
  return [...new Set([...going, ...queued])].flatMap((id) => s.agents[id] ?? []);
}

/** What the gate (queuegate.ts) needs to know of an agent's sends. */
const sends = (agentId: string): gate.Sends => ({
  sendingSince: sending.get(agentId),
  lastSent: lastSent.get(agentId),
  lastTyped: lastTyped.get(agentId),
});

/** When a thread's log last said its turn ended, from the latest read of it
 *  (heldAtPrompt). Reading the log is cheap: Rust keeps each one open and
 *  reads on from where it was. */
async function turnEndedOf(a: Agent): Promise<number | null> {
  if (!a.session_id) return null;
  try {
    const t = isPreview()
      ? (await import("./mock")).mockTranscript(getState(), a.id)
      : await invoke<{ turnEndedAt?: number | null } | null>("thread_transcript", {
          session: a.session_id,
          from: Number.MAX_SAFE_INTEGER,
          kind: a.kind,
        });
    return t?.turnEndedAt ?? null;
  } catch {
    return null;
  }
}

/** Called on what goes into an agent's terminal from its view: a queued
 *  prompt waits rather than land in the middle of what you're typing. */
export function noteTyped(agentId: string, data = "") {
  if (isReport(data)) return;
  lastTyped.set(agentId, Date.now());
  typedIn(agentId);
}

/** Whether `a`'s terminal shows a question with choices right now. */
async function asking(a: Agent): Promise<boolean> {
  const lines = await readScreen(a).catch(() => null);
  return !!lines && (!!findQuestion(lines) || claudeAsk(lines) !== undefined);
}

/** Type `text` into a live agent mid-turn, as deliverPrompt does, but
 *  looking at its screen first and again before the Enter: a permission
 *  prompt can come up at any moment while it works, and an Enter landing in
 *  one would pick its highlighted choice. With one up, nothing more is
 *  typed and this throws. */
async function deliverGuarded(a: Agent, text: string) {
  const asked = () => new Error(`${a.name} just asked you something. Your message wasn't sent.`);
  await clearLimitMenu(a);
  if (await asking(a)) throw asked();
  const session = { Agent: a.id };
  await sendInput(session, promptKeys(a.kind, text));
  await new Promise((r) => setTimeout(r, 150));
  await beforeEnter(a);
  if (await asking(a)) throw asked();
  await sendInput(session, "\r");
}

/** Claude threads whose message was held at a usage limit when it was last
 *  tried: when that was, and why. */
const heldAt = new Map<string, { at: number; why: string; known: boolean }>();

/** Its last hold, while that still stands: it may have gone on since, by its
 *  machine or another copy of the app. */
function holdOf(id: string) {
  const h = heldAt.get(id);
  if (!h || healthOf(id)?.limit) return h;
  // Held before its machine had said so, it's given a moment to.
  if (!h.known && Date.now() - h.at < 90_000) return h;
  heldAt.delete(id);
  return undefined;
}

/** Throws HeldAtLimit when `a` has no menu up but its plan has no room. */
async function needsRoom(a: Agent) {
  const why = limitHolds(healthOf(a.id)?.limit);
  if (why && !(await limitMenuUp(a))) throw new HeldAtLimit(`${a.name} is stopped at a usage limit: ${why}`, { cause: why });
}

/** Whether `a` is a Claude thread shown as stopped at a usage limit: its
 *  queue may go then, for its machine lets it only once there's room. */
const atLimit = (a: Agent) => a.kind === "claude" && !!getState().limits[a.id];

/** Why a message for `agentId` waits at a usage limit, or null. */
export function limitHeld(agentId: string): string | null {
  const a = getState().agents[agentId];
  return holdOf(agentId)?.why ?? (a && atLimit(a) ? limitHolds(healthOf(agentId)?.limit) : null);
}

let typed: (agent: Agent, text: string) => Promise<void> = async () => {};

/** Called after each prompt this file types, and waited for before the next
 *  goes to that thread: a model switch has a question to answer first
 *  (stripSwitch.ts). */
export function onTyped(fn: typeof typed) {
  typed = fn;
}

async function type(agent: Agent, item: Queued, select: boolean, guarded = false, again = true) {
  const { text, room } = item;
  // One that may only go now isn't followed, for it would be sent again.
  if (again && !isCommand(text)) landing.begin(agent.id, item);
  sending.set(agent.id, Date.now());
  // Stamped before typing: a turn that starts and ends before followUp
  // returns still counts as after it.
  const before = lastSent.get(agent.id);
  lastSent.set(agent.id, Date.now());
  typedIn(agent.id);
  const unsent = () => void (before === undefined ? lastSent.delete(agent.id) : lastSent.set(agent.id, before));
  const command = trackedCommand(agent.kind, text);
  const run = command === null ? null : startRun(agent.id, command);
  try {
    if (room) await needsRoom(agent);
    // Yours to the assistant: its machine hears so before it reads it.
    const telling = tellSaid(agent.id, text, (said) => invokeOn(getState().machineOf[agent.id] ?? null, "assistant_said", { said }));
    if (telling) await telling;
    // Mid-turn, into a live agent: watching for a prompt coming up.
    if (guarded && agent.alive) await deliverGuarded(agent, text);
    else await followUp(agent, text, { select });
    const now = getState().agents[agent.id];
    if (again && now && !guarded && startsTurn(text, now)) landing.typed(item.id, now.status_changed_at);
    else {
      landing.end(item.id);
      wakes.clear(agent.id);
    }
    heldAt.delete(agent.id);
    wentOnFrom(agent.id);
    await typed(agent, text);
    // A model or effort switch starts no turn, so nothing waits for one.
    if (changeIn(text)) unsent();
  } catch (e) {
    landing.end(item.id);
    if (run) endRun(agent.id, run);
    unsent();
    if (e instanceof HeldAtLimit) heldAt.set(agent.id, { at: Date.now(), why: String(e.cause ?? e.message), known: !!healthOf(agent.id)?.limit });
    throw e;
  } finally {
    sending.delete(agent.id);
  }
}

const newItem = (text: string): Queued => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text, at: Date.now() });

/** Queue `text` for `agent`, or send it now if the agent is idle and
 *  nothing is queued ahead of it. The agent is looked up afresh: a dialog
 *  may have been open for a while. Resolves with what happened. `stay`
 *  keeps you on the view you sent it from. `turnEndedAt` is when the thread's
 *  log says its turn ended (heldAtPrompt): it may still be "running" for its
 *  background subagents, with its CLI reading. `onlyNow` throws NotNow rather
 *  than queue it: for an answer to a question that may not be asked later. */
export async function enqueue(
  agent: Agent,
  text: string,
  opts: { stay?: boolean; turnEndedAt?: number | null; afterAgents?: boolean; notBefore?: number; by?: "reader"; room?: boolean; onlyNow?: boolean; from?: string } = {},
): Promise<"sent" | "queued"> {
  const how = await enqueueAs(agent, text, opts);
  // A reply you typed, for the metrics (S79): sent now or queued.
  if (opts.by) track("action", "reply.send", { ok: true, via: opts.by, kind: how });
  return how;
}

async function enqueueAs(
  agent: Agent,
  text: string,
  opts: { stay?: boolean; turnEndedAt?: number | null; afterAgents?: boolean; notBefore?: number; room?: boolean; onlyNow?: boolean; from?: string },
): Promise<"sent" | "queued"> {
  const was = getState().agents[agent.id] ?? agent;
  const later = !gate.due(opts, Date.now());
  // Not handed the log's turn ending (Decisions, the palette, menus): read
  // it, so a reply to a thread held for its subagents goes straight in.
  const ended =
    opts.turnEndedAt !== undefined || opts.afterAgents || was.status !== "running" ? opts.turnEndedAt : await turnEndedOf(was);
  const s = getState();
  const now = s.agents[agent.id] ?? agent;
  const ahead = s.queue[agent.id] ?? [];
  const reading = !opts.afterAgents && gate.reads(now, ended, sends(now.id));
  // What you write yourself doesn't wait behind a lead's message that's held
  // for room: it may be the `/model` that gets the thread going.
  const first = opts.room ? ahead : ahead.filter((q) => !(q.room && atLimit(now)));
  const item: Queued = newItem(text);
  if (opts.afterAgents) item.afterAgents = true;
  if (opts.room) item.room = true;
  if (opts.from) item.from = opts.from;
  if (later) item.notBefore = opts.notBefore;
  if (!later && !first.length && s.link.state === "connected") {
    // Its limit's menu may be up before anyone has said so.
    const goes = reading || gate.readyForNext(now, sends(now.id)) || atLimit(now) || (!opts.afterAgents && now.status === "running" && (await limitMenuUp(now)));
    try {
      if (goes) {
        await type(now, item, !opts.stay, false, !opts.onlyNow);
        return "sent";
      }
    } catch (e) {
      // At a usage limit with no room: it waits in the queue for that.
      if (!(e instanceof HeldAtLimit)) throw e;
      if (opts.onlyNow) throw new NotNow("The thread is stopped at its usage limit");
    }
  }
  if (opts.onlyNow) throw new NotNow(first.length ? "Another message is already waiting to go to the thread" : "The thread may still be taking the last message. Try again in a minute");
  write(agent.id, [...(getState().queue[agent.id] ?? []), item]);
  return "queued";
}

/** Hand `prompt` to the branch's agent like runOnWorktree does, except that
 *  an agent still mid-turn gets it queued rather than refused; or to `to`,
 *  a thread picked by hand. Resolves with a line saying what happened. */
export async function handToBranch(worktreeId: string, prompt: string, what: string, to?: Agent): Promise<string> {
  const taker: ReturnType<typeof takerFor> = to ? { kind: "agent", agent: to } : takerFor(getState(), worktreeId);
  if (taker.kind === "new") {
    const settings = await readSettings();
    await createAgent({ worktree: worktreeId, kind: defaultKind(settings), settings, prompt });
    return `Started an agent to ${what}`;
  }
  const how = await enqueue(taker.agent, prompt);
  return how === "sent"
    ? `Asked ${taker.agent.name} to ${what}`
    : `Queued for ${taker.agent.name}: sent when its turn ends`;
}

/** Change what a queued prompt says, before it goes. False when it's gone
 *  (sent, or taken back) and there's nothing to change. */
export function editQueued(agentId: string, id: string, text: string): boolean {
  const items = getState().queue[agentId] ?? [];
  if (!items.some((q) => q.id === id)) return false;
  write(agentId, items.map((q) => (q.id === id ? { ...q, text } : q)));
  return true;
}

/** Set (or clear) a flag on one queued message. */
function mark<F extends "sending" | "editing">(agentId: string, id: string, flag: F, to: Queued[F]) {
  const items = getState().queue[agentId] ?? [];
  if (!items.some((q) => q.id === id && q[flag] !== to)) return;
  write(
    agentId,
    items.map((q) => {
      if (q.id !== id) return q;
      const rest = { ...q };
      delete rest[flag];
      return to ? { ...rest, [flag]: to } : rest;
    }),
  );
}

/** A queued message opened to edit (true) or closed again: while it's open
 *  it isn't sent, nor anything queued behind it. False when it's gone,
 *  already going, or open in another window, whose editor it stays. */
export function editingQueued(agentId: string, id: string, on: boolean): boolean {
  const item = (getState().queue[agentId] ?? []).find((q) => q.id === id);
  if (!item || (on && item.sending) || (item.editing && item.editing !== WINDOW_LABEL)) return false;
  mark(agentId, id, "editing", on ? WINDOW_LABEL : undefined);
  return true;
}

/** Move queued message `id` to place `to` (steer.ts moveQueued): the one
 *  being sent stays first. */
export function moveInQueue(agentId: string, id: string, to: number) {
  const items = getState().queue[agentId] ?? [];
  const moved = moveQueued(items, id, to, items.find((q) => q.sending)?.id ?? null);
  if (moved) write(agentId, moved);
}

/** When the queued prompt `id` went to its agent; undefined while it's
 *  queued, or once it's been taken back or edited out of the queue. */
export function queuedSentAt(id: string): number | undefined {
  return sentAt.get(id);
}

/** Send a queued prompt without waiting: for a thread at its prompt with
 *  subagents still out, or one whose turn is over and the prompt hasn't
 *  gone. Mid-turn, `how` steers it in (typed now, read at the agent's next
 *  step) or stops the turn first. If it can't go, it goes back in the queue
 *  and this throws. */
export async function sendQueued(agent: Agent, id: string, turnEndedAt: number | null | undefined, how: "send" | "steer" | "interrupt" = "send") {
  const items = getState().queue[agent.id] ?? [];
  const item = items.find((q) => q.id === id);
  if (!item) return;
  const now = getState().agents[agent.id] ?? agent;
  if (item.editing) throw new Error("It's open to edit");
  if (!gate.due(item, Date.now())) throw new Error("It's held until the limit resets");
  if (now.status === "needs_feedback" && !atLimit(now)) throw new Error(`${now.name} is waiting on a choice`);
  if (how === "send" && !atLimit(now) && !canSendQueued(now, turnEndedAt)) throw new Error(`${now.name} isn't at its prompt`);
  sentAt.set(id, Date.now());
  write(agent.id, items.filter((q) => q.id !== id));
  try {
    if (how === "interrupt") await interrupt(now);
    await type(now, { ...item, room: undefined }, false, how !== "send");
  } catch (e) {
    sentAt.delete(id);
    write(agent.id, [item, ...(getState().queue[agent.id] ?? [])]);
    throw e;
  }
}

/** Stop the turn (Esc, as ⌃C does in the Read view), and give the CLI a
 *  moment to come back to its prompt before anything is typed. */
async function interrupt(a: Agent) {
  if (a.status !== "running") return;
  await stopTurn(a);
  await new Promise((r) => setTimeout(r, INTERRUPT_SETTLE_MS));
}
const INTERRUPT_SETTLE_MS = 600;

/** Type `text` into `agent` now, mid-turn or not: Claude Code reads it at
 *  its next step (steering). `interrupt` stops the turn first, for an agent
 *  that can't take a message mid-turn. Never into one waiting on a choice,
 *  which the text would answer, unless `cleared`: its screen was just read
 *  and shows no choice, though the daemon hasn't said so yet. */
export async function sendNow(agent: Agent, text: string, how: "steer" | "interrupt", cleared = false) {
  const now = getState().agents[agent.id] ?? agent;
  if (now.status === "needs_feedback" && !cleared && !atLimit(now)) throw new Error(`${now.name} is waiting on a choice`);
  if (how === "interrupt") await interrupt(now);
  await type(now, newItem(text), false, true);
}

/** Whether a queued prompt for `a` can go now, by hand: it's at its prompt,
 *  done with its turn or held there for its subagents. */
export function canSendQueued(a: Agent, turnEndedAt: number | null | undefined, now = Date.now()): boolean {
  return gate.canSendQueued(a, turnEndedAt, sends(a.id), now);
}

/** Put `items` back as `agentId`'s queue: a Send all that couldn't go. */
export function putQueue(agentId: string, items: Queued[]) {
  write(agentId, items);
}

export function unqueue(agentId: string, id: string) {
  write(agentId, (getState().queue[agentId] ?? []).filter((q) => q.id !== id));
}

function onScreen(agentId: string): boolean {
  const sel = getState().selectedSession;
  return (!!sel && "Agent" in sel && sel.Agent === agentId) || inWindow(agentId);
}

/** The log's turn ending, for the queue's next prompt to `a`: undefined
 *  (wait for the subagents too) for one marked afterAgents, or while it
 *  isn't running and there's nothing to read. */
async function endingFor(a: Agent, next: Queued): Promise<number | null | undefined> {
  return next.afterAgents || a.status !== "running" ? undefined : await turnEndedOf(a);
}

/** Which of `items` goes next: the first, but at a usage limit what you wrote
 *  goes before a lead's that waits for room. */
function nextOf(a: Agent | undefined, items: Queued[]): Queued | undefined {
  const yours = a && items[0]?.room && !items[0].sending && atLimit(a) ? items.find((q) => !q.room && !q.editing && gate.due(q, Date.now())) : undefined;
  return yours ?? items[0];
}

/** Whether the queue may wake its thread. In a serve, for a lead, or for one
 *  sent once already, nobody else will: a nudge waited for good behind a
 *  message to a thread cut off. */
const wakesFor = (agentId: string) => onScreen(agentId) || IS_HAND || !!getState().queue[agentId]?.some((q) => q.from || q.sent !== undefined);

async function sendNext(agentId: string) {
  const first = getState().agents[agentId];
  const next = nextOf(first, getState().queue[agentId] ?? []);
  if (!next || !first || !gate.due(next, Date.now()) || next.editing || next.sending) return;
  const ended = await endingFor(first, next);
  if (atLimit(first)) {
    // You may be answering its menu yourself.
    if (Date.now() - (lastTyped.get(agentId) ?? 0) < gate.TYPING_MS || gate.busy(sends(agentId))) return;
    if (!triesNow(healthOf(agentId)?.limit, holdOf(agentId)?.at)) return;
  } else if (gate.holdNext(first, sends(agentId), wakesFor(agentId), Date.now(), ended)) return;
  else if (holdOf(agentId) && !triesNow(healthOf(agentId)?.limit, holdOf(agentId)?.at)) return;
  const asleep = !first.alive;
  const mine = { at: Date.now() };
  if (asleep) {
    // One that hangs doesn't keep the others asleep.
    if ((waking && Date.now() - waking.at < gate.SEND_MS) || !wakes.due(agentId)) return;
    waking = mine;
  }
  try {
    await sendFirst(agentId, first, next);
  } finally {
    if (waking === mine) waking = null;
  }
}

async function sendFirst(agentId: string, first: Agent, next: Queued) {
  sending.set(agentId, Date.now());
  // It's going: it can't move or be opened to edit meanwhile.
  mark(agentId, next.id, "sending", true);
  try {
    // Let the CLI settle back to its prompt before typing into it.
    await new Promise((r) => setTimeout(r, 1_200));
  } finally {
    sending.delete(agentId);
  }
  // Still marked as going through the last checks, so it can't be opened
  // to edit between them and the send; unmarked if it doesn't go after all.
  const ending = await endingFor(getState().agents[agentId] ?? first, next).catch(() => undefined);
  const now = getState().agents[agentId];
  const items = getState().queue[agentId] ?? [];
  // Still first, unless it was one that goes before a lead's.
  const still = items.find((q) => q.id === next.id && (q === items[0] || (!!now && atLimit(now) && !!items[0].room)));
  const rest = items.filter((q) => q.id !== next.id);
  const go =
    !!now && !!still && !still.editing && (atLimit(now) || gate.readyForNext(now, sends(agentId)) || (ending !== undefined && gate.reads(now, ending, sends(agentId))));
  if (!go || !now) {
    // It started another turn meanwhile, or the item was removed or opened.
    mark(agentId, next.id, "sending", undefined);
    return;
  }
  // What it says now: an edit saved before it was marked counts.
  const { sending: _s, ...item } = still;
  sentAt.set(item.id, Date.now());
  write(agentId, rest);
  try {
    await type(now, item, false);
    // Its chat shows it go.
    if (!getState().selectedSession || (getState().selectedSession as { Agent?: string }).Agent !== agentId || getState().view !== "sessions") flash(`Sent the queued prompt to ${now.name}`);
  } catch (e) {
    const limit = e instanceof HeldAtLimit;
    const why = e instanceof Error ? e.message : String(e);
    if (!limit && !now.alive) wakes.fail(agentId);
    // Every lead's message waiting there hears why, not only the first.
    if (!limit) sayAll(now, why);
    putBack(now, item, limit ? null : `${why}. Observatory tries again by itself, so don't send it again`);
    // Still no room at its usage limit: its row says so, and it's tried again.
    if (!limit) flash(`Couldn't send the queued prompt: ${why}`);
  }
}

/** Tell the leads whose messages wait behind the first why they do, once. */
function sayAll(a: Agent, why: string) {
  const items = getState().queue[a.id] ?? [];
  const tells = items.filter((q) => q.from && !q.said);
  if (!tells.length) return;
  write(a.id, items.map((q) => (q.from ? { ...q, said: true as const } : q)));
  for (const q of tells) untaken(a, q, `${why}. Observatory tries again by itself, so don't send it again`);
}

/** Mount once: loads the queue and sends each agent's next prompt when its
 *  turn finishes. */
export function useQueueRunner() {
  useEffect(() => {
    const stored = load();
    // What was going in as the app went: it may not have.
    for (const g of landing.start()) stored[g.agent] = [{ ...g.item, sent: g.item.sent ?? 0 }, ...(stored[g.agent] ?? []).filter((q) => q.id !== g.item.id)];
    setState({ queue: stored });
    save(stored);
    const off = onAgentStatus((agent) => {
      if (agent.status === "finished") void sendNext(agent.id);
    });
    // A sweep for what the status events can't catch: an agent that went
    // idle while the app was closed or while you were typing, one that
    // booted without a prompt, and one deleted or archived (its queue goes
    // with it).
    const sweep = setInterval(() => {
      const s = getState();
      if (!s.loaded || s.link.state !== "connected") return;
      lookAtTyped();
      for (const [id, items] of Object.entries(s.queue)) {
        const a = s.agents[id];
        // On a machine that isn't in yet: not gone, only not here.
        if (!a && !allLanded(s)) continue;
        if (!a || a.archived) {
          write(id, []);
          flash(`Dropped ${items.length} queued ${items.length === 1 ? "prompt" : "prompts"}: ${a ? `${a.name} was archived` : "its task is gone"}`);
        } else void sendNext(id);
      }
    }, 5_000);
    return () => {
      off();
      clearInterval(sweep);
    };
  }, []);
}
