// What an agent's terminal shows right now, without attaching to it: the end
// of its output (TailOutput) played into an off-screen xterm, then read back
// as plain lines. From those the shared question reader (question.ts) finds
// a permission prompt or a menu to answer with buttons. As the desktop's
// screen.ts, with xterm's headless build, which needs no DOM. A full-screen
// CLI redraws only what changes, so of a thread that waits its screen is kept
// up from all nebula holds (screenKept.ts, shared): the end alone was a few
// loose words of its prompt, or nothing.
import "./navigatorShim";
import { Terminal } from "@xterm/headless";
import type { Agent, SessionRef } from "@shared/nebula/types";
import { promptKeys, stopKeys } from "@shared/nebula/typed";
import { findQuestion, type Choice, type Question } from "@shared/nebula/question";
import { SCROLLBACK, screenStart } from "@shared/nebula/tallPrompt";
import { createKept, drawsInPlace, type History } from "@shared/nebula/screenKept";
import { markPicked } from "@shared/nebula/openCodeAsk";
import { markStep } from "@shared/nebula/claudeAsk";
import { aboutOf } from "./answerGate";
import { conn } from "./client";
import { decodeBase64 } from "@/lib/base64";
import { errText } from "./hostClient";
import { heldError } from "@shared/nebula/limitGate";
import { limitBlocks } from "./limitMenu";
import { getApp, liveOf } from "./store";
import { guessSize, listed, readAsk } from "./terminalAsk";
import { DEFAULT_SIZE, notedSize, sizeFor } from "./termSize";
import { track } from "@/metrics/track";

/** The grid the agent's PTY was last drawn for: the size the server sends
 *  with its output, else (an older server) what the output itself says
 *  (guessSize(): the width of the last full-width rule it drew), else the
 *  size the phone's own terminal gave it, else the desktop's default
 *  (termSize.ts). Read at another width, a prompt drawn the width of the
 *  Mac's pane wraps and its choices can't be read (S78), or can and aren't
 *  what it asks: with no width to go by, a prompt drawn in place isn't read. */
export { noteSize } from "./termSize";

const END = 48_000;
const keptKey = (hostId: string, id: string) => `${hostId}\n${id}`;
/** When a CLI was last made to draw its screen again, nebula having lost the start. */
const redrawn = new Map<string, number>();
/** The history read under way: one at a time, as each can be a MB. */
let turn: Promise<unknown> = Promise.resolve();

const kept = createKept(
  (opts) => new Terminal(opts) as unknown as ReturnType<Parameters<typeof createKept>[0]>,
  (key) => {
    const [hostId, id] = key.split("\n");
    const got = turn.then(async () => {
      const all = await conn(hostId).invoke<(Omit<History, "data"> & { data: string }) | null>("screen_history", { session: { Agent: id }, end: END });
      if (!all) return null;
      const data = decodeBase64(all.data);
      if (all.end_seq > data.length) redrawn.set(key, Date.now());
      return { ...all, data };
    });
    turn = got.catch(() => {});
    return got;
  },
);

/** How long a CLI has to draw its screen again, and how often it's looked for. */
const REDRAW_MS = 2_000;
const REDRAW_EVERY_MS = 250;

/** Whether a waiting thread's screen shows nothing to answer. */
const loose = (lines: string[]) => (readAsk(lines)?.kind ?? "text") === "text";

/** The end of `agent`'s output, and its screen where that takes more than
 *  the end: `lines` null when it doesn't. */
async function look(hostId: string, agent: Agent, maxBytes: number, sure: boolean) {
  const key = keptKey(hostId, agent.id);
  const get = () => conn(hostId).tailOutput({ Agent: agent.id }, maxBytes);
  const read = (t: NonNullable<Awaited<ReturnType<typeof get>>>, fresh: boolean) => kept.read(key, t, maxBytes, false, fresh);
  let tail = await get();
  if (!tail) return null;
  let lines = await read(tail, sure);
  while (lines && loose(lines) && Date.now() - (redrawn.get(key) ?? 0) < REDRAW_MS) {
    await new Promise((r) => setTimeout(r, REDRAW_EVERY_MS));
    tail = await get();
    if (!tail) return null;
    lines = await read(tail, false);
  }
  return { tail, lines };
}

/** The thread's screen as plain lines; null when it has no live terminal,
 *  none of them when it can't be read. It throws when the machine doesn't
 *  answer: that says nothing of the thread. `sure`: for a key about to be
 *  pressed, so it goes by nothing kept from before, and throws where the end
 *  of the output alone may not say it all. */
export async function readScreen(hostId: string, agent: Agent, maxBytes = END, sure = false): Promise<string[] | null> {
  const key = keptKey(hostId, agent.id);
  if (!agent.alive) {
    kept.drop(key);
    return null;
  }
  // Only one that waits is worth its whole output; a working one's end says
  // what it's doing.
  if (sure || agent.status === "needs_feedback") {
    try {
      const got = await look(hostId, agent, maxBytes, sure);
      if (!got) return null;
      return got.lines ?? (await fromEnd(hostId, agent, got.tail, true, got.tail.data.length >= maxBytes));
    } catch (e) {
      // An older Observatory can't give more than the end: go by that.
      if (sure && !/not available/.test(errText(e))) throw new Error(`Couldn't check what ${agent.name} is asking now, so nothing was pressed. Try again, or answer it in its terminal.`);
    }
  } else kept.drop(key);
  const tail = await conn(hostId).tailOutput({ Agent: agent.id }, maxBytes);
  if (!tail) return null;
  return fromEnd(hostId, agent, tail, sure || agent.status === "needs_feedback", tail.data.length >= maxBytes);
}

/** The screen the end of its output draws; none of it for a prompt (`asked`)
 *  drawn in place at a width nothing says, as rows run together make choices
 *  it isn't offering. Nor where the start is missing (`cut`) and only loose
 *  words of it are left: a reply typed under them could pick a choice that
 *  isn't shown. */
async function fromEnd(hostId: string, agent: Agent, tail: { cols?: number; rows?: number; data: Uint8Array }, asked: boolean, cut: boolean): Promise<string[]> {
  const noted = notedSize(hostId, agent.id);
  const guess = guessSize(tail.data);
  const known = tail.cols || guess.cols || (noted && noted.cols >= guess.past && guess.takes(noted.cols) ? noted.cols : 0);
  const inPlace = asked && drawsInPlace(tail.data);
  if (!known && inPlace) return [];
  const cols = known || Math.max(DEFAULT_SIZE.cols, guess.past);
  const rows = tail.rows || guess.rows || (noted ?? DEFAULT_SIZE).rows;
  const term = new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
  try {
    await new Promise<void>((r) => term.write(tail.data, r));
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i);
      lines.push(markPicked(line?.translateToString(true) ?? "", (col) => line?.getCell(col)));
    }
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const seen = markStep(lines, (row, col) => buf.getLine(row)?.getCell(col)).slice(screenStart(lines, rows));
    return inPlace && cut && loose(seen) ? [] : seen;
  } finally {
    term.dispose();
  }
}

/** Pick a choice, after checking the same question is still on screen: the
 *  agent may have moved on, or you answered it on the Mac. A choice reached
 *  by arrow keys (a row of choices, a list without numbers) is guarded:
 *  the arrows, then a look at where the mark landed, and Enter or space
 *  only once the same question has its mark on the same row (its place and
 *  its label). Anywhere else (a row added, a key lost, the next tab's own
 *  Next), it throws and presses nothing more. */
export async function answer(hostId: string, agent: Agent, q: Question, choice: Choice): Promise<void> {
  const lines = await readScreen(hostId, agent, undefined, true);
  const now = lines && questionOf(lines);
  const at = now && aboutOf(now) === aboutOf(q) ? now.choices.findIndex((c) => c.key === choice.key && c.label === choice.label) : -1;
  if (!now || at < 0) throw new Error(`${agent.name} isn't asking that any more`);
  const same = now.choices[at];
  const moves = same.keys?.slice(0, -1) ?? [];
  if (!moves.length || !moves.every((k) => ARROWS.has(k))) return sendChoice(hostId, { Agent: agent.id }, same);
  const ref = { Agent: agent.id };
  await sendChoice(hostId, ref, { ...same, keys: moves });
  const until = Date.now() + LANDED_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, LANDED_EVERY_MS));
    const again = await readScreen(hostId, agent).catch(() => null);
    const q2 = again && questionOf(again);
    const on = q2 && aboutOf(q2) === aboutOf(now) ? q2.choices[at] : undefined;
    if (on?.selected && on.label === same.label) return conn(hostId).sendInput(ref, same.keys![same.keys!.length - 1]);
  }
  throw new Error(`"${same.label}" wasn't ticked. Try again.`);
}

/** The question on a screen: one the desktop reads, else a list the phone does. */
const questionOf = (lines: string[]) => findQuestion(lines) ?? listed(lines);
const ARROWS = new Set(["\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D"]);
/** How long the mark has to land, and how often it's looked for. */
const LANDED_MS = 1_500;
const LANDED_EVERY_MS = 120;

/** Its key, or its arrow keys then Enter one at a time, so the CLI reads
 *  each as its own press. */
export const sendChoice = (hostId: string, ref: SessionRef, choice: Choice): Promise<void> => pressKeys(hostId, ref, choice.keys ?? [choice.key]);

async function pressKeys(hostId: string, ref: SessionRef, keys: string[]): Promise<void> {
  for (const [n, k] of keys.entries()) {
    if (n) await new Promise((r) => setTimeout(r, 60));
    await conn(hostId).sendInput(ref, k);
  }
}

/** Type a reply and submit it as the desktop's deliverPrompt does: the keys
 *  its CLI takes as a prompt line, then Enter on its own. */
export async function deliverPrompt(hostId: string, agent: Agent, prompt: string) {
  const session = { Agent: agent.id };
  const c = conn(hostId);
  const why = await limitBlocks(hostId, agent);
  if (why) throw new Error(heldError(agent.name, why));
  await c.sendInput(session, promptKeys(agent.kind, prompt));
  await new Promise((r) => setTimeout(r, 150));
  if (await limitBlocks(hostId, agent, true)) throw new Error(`${agent.name} reached its usage limit as this was typed. It wasn't sent`);
  await c.sendInput(session, "\r");
}

/** Send a follow-up. A thread that's asleep (reaped when idle) is woken by
 *  attaching it, and gets the prompt once its CLI has had a moment to come
 *  up, as the desktop's followUp does. */
export async function reply(hostId: string, agent: Agent, text: string) {
  try {
    await replyNow(hostId, agent, text);
    track("action", "reply.send", { ok: true, via: "reader" }, hostId);
  } catch (e) {
    track("action", "reply.send", { ok: false, via: "reader" }, hostId);
    throw e;
  }
}

async function replyNow(hostId: string, agent: Agent, text: string) {
  const live = () => liveOf(getApp(), hostId).world.agents[agent.id] ?? agent;
  if (live().alive) return deliverPrompt(hostId, live(), text);
  const session = { Agent: agent.id };
  const c = conn(hostId);
  void c.attach(session, sizeFor(hostId, agent.id)).catch(() => {});
  try {
    const deadline = Date.now() + 20_000;
    while (!live().alive) {
      if (Date.now() > deadline) throw new Error(`${agent.name} didn't start; try again once it's up`);
      await new Promise((r) => setTimeout(r, 300));
    }
    await new Promise((r) => setTimeout(r, 2_500));
    await deliverPrompt(hostId, live(), text);
  } finally {
    void c.detach(session).catch(() => {});
  }
}

/** Stop the turn under way: Esc, as its CLI takes it (stopKeys). */
export const stopTurn = (hostId: string, agent: Agent) => pressKeys(hostId, { Agent: agent.id }, stopKeys(agent.kind));
