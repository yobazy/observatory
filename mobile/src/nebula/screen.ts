// What an agent's terminal shows right now, without attaching to it: the end
// of its output (TailOutput) played into an off-screen xterm, then read back
// as plain lines. From those the shared question reader (question.ts) finds
// a permission prompt or a menu to answer with buttons. As the desktop's
// screen.ts, with xterm's headless build, which needs no DOM.
import "./navigatorShim";
import { Terminal } from "@xterm/headless";
import type { Agent, SessionRef } from "@shared/nebula/types";
import { promptKeys, stopKeys } from "@shared/nebula/typed";
import { findQuestion, type Choice, type Question } from "@shared/nebula/question";
import { SCROLLBACK, screenStart } from "@shared/nebula/tallPrompt";
import { markPicked } from "@shared/nebula/openCodeAsk";
import { markStep } from "@shared/nebula/claudeAsk";
import { conn } from "./client";
import { heldError } from "@shared/nebula/limitGate";
import { limitBlocks } from "./limitMenu";
import { getApp, liveOf } from "./store";
import { guessSize, listed } from "./terminalAsk";
import { sizeFor } from "./termSize";
import { track } from "@/metrics/track";

/** The grid the agent's PTY was last drawn for: the size the server sends
 *  with its output, else (an older server) what the output itself says
 *  (guessSize(): the width of the last full-width rule it drew), else the
 *  size the phone's own terminal gave it, else the desktop's default
 *  (termSize.ts). Read at another width, a prompt drawn the width of the
 *  Mac's pane wraps and its choices can't be read (S78). */
export { noteSize } from "./termSize";

export async function readScreen(hostId: string, agent: Agent, maxBytes = 48_000): Promise<string[] | null> {
  if (!agent.alive) return null;
  const tail = await conn(hostId).tailOutput({ Agent: agent.id }, maxBytes);
  if (!tail) return null;
  const noted = sizeFor(hostId, agent.id);
  const guess = guessSize(tail.data);
  const cols = tail.cols || guess.cols || noted.cols;
  const rows = tail.rows || guess.rows || noted.rows;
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
    return markStep(lines, (row, col) => buf.getLine(row)?.getCell(col)).slice(screenStart(lines, rows));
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
  const lines = await readScreen(hostId, agent);
  const now = lines && questionOf(lines);
  const at = now && now.prompt === q.prompt && now.about === q.about ? now.choices.findIndex((c) => c.key === choice.key && c.label === choice.label) : -1;
  if (!now || at < 0) throw new Error(`${agent.name} isn't asking that any more`);
  const same = now.choices[at];
  const moves = same.keys?.slice(0, -1) ?? [];
  if (!moves.length || !moves.every((k) => ARROWS.has(k))) return sendChoice(hostId, { Agent: agent.id }, same);
  const ref = { Agent: agent.id };
  await sendChoice(hostId, ref, { ...same, keys: moves });
  const until = Date.now() + LANDED_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, LANDED_EVERY_MS));
    const again = await readScreen(hostId, agent);
    const q2 = again && questionOf(again);
    const on = q2 && q2.prompt === now.prompt && q2.about === now.about ? q2.choices[at] : undefined;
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
