// What an agent's terminal shows right now, without attaching to it: the end
// of its output (TailOutput) played into an off-screen xterm, then read back
// as plain lines. From those the shared question reader (question.ts) finds
// a permission prompt or a menu to answer with buttons. As the desktop's
// screen.ts, with xterm's headless build, which needs no DOM.
import "./navigatorShim";
import { Terminal } from "@xterm/headless";
import type { Agent, SessionRef } from "@shared/nebula/types";
import type { Choice, Question } from "@shared/nebula/question";
import { conn } from "./client";
import { getApp, liveOf } from "./store";
import { guessSize, readAsk } from "./terminalAsk";
import { sizeFor } from "./termSize";
import { track } from "@/metrics/track";

/** The grid the agent's PTY was last drawn for: what its output says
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
  const cols = guess.cols ?? noted.cols;
  const rows = guess.rows ?? noted.rows;
  const term = new Terminal({ cols, rows, scrollback: 200, allowProposedApi: true });
  try {
    await new Promise<void>((r) => term.write(tail.data, r));
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? "");
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.slice(-rows);
  } finally {
    term.dispose();
  }
}

/** Pick a choice, after checking the same question is still on screen: the
 *  agent may have moved on, or you answered it on the Mac. */
export async function answer(hostId: string, agent: Agent, q: Question, choice: Choice): Promise<void> {
  const lines = await readScreen(hostId, agent);
  const ask = lines && readAsk(lines);
  const now = ask?.kind === "question" ? ask.q : null;
  const same = now && now.prompt === q.prompt && now.choices.find((c) => c.key === choice.key && c.label === choice.label);
  if (!same) throw new Error(`${agent.name} isn't asking that any more`);
  await sendChoice(hostId, { Agent: agent.id }, same);
}

/** Its key, or its arrow keys then Enter one at a time, so the CLI reads
 *  each as its own press. */
export async function sendChoice(hostId: string, ref: SessionRef, choice: Choice): Promise<void> {
  const c = conn(hostId);
  if (!choice.keys) return c.sendInput(ref, choice.key);
  for (const [n, k] of choice.keys.entries()) {
    if (n) await new Promise((r) => setTimeout(r, 60));
    await c.sendInput(ref, k);
  }
}

/** Type a reply and submit it as the desktop's deliverPrompt does: one line
 *  as keystrokes, several as a bracketed paste, then Enter on its own. */
export async function deliverPrompt(hostId: string, agent: Agent, prompt: string) {
  const session = { Agent: agent.id };
  const c = conn(hostId);
  await c.sendInput(session, prompt.includes("\n") ? `\x1b[200~${prompt}\x1b[201~` : prompt);
  await new Promise((r) => setTimeout(r, 150));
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

/** Stop the turn under way: Esc, which Claude Code and Codex read as stop. */
export const stopTurn = (hostId: string, agent: Agent) => conn(hostId).sendInput({ Agent: agent.id }, "\x1b");
