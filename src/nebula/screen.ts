// What an agent's terminal shows right now, without attaching to it: the
// end of its output (TailOutput) played into an off-screen xterm, so cursor
// moves and redraws land where they would on screen, then read back as
// plain lines. From those, a question with numbered choices — a permission
// prompt — can be answered from outside the terminal.
import { invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { decode, promptAnswered, sendInput, tailOutput } from "./client";
import type { Agent, SessionRef } from "./types";
import { findQuestion, stillThere, type Choice, type Question } from "./question";
import { REPLAY_GRID, replayScreen } from "./replay";
import { createKept, type History } from "./screenKept";
import { onAnySessionExit } from "./taps";
import { forgetKeys } from "./typed";

export { findQuestion, lastRows, looksLikePicker, type Choice, type Question } from "./question";

/** The grid each agent's PTY was last sized to by this app, and the main
 *  terminal's for ones it never sized: what a new attach sizes it to, and
 *  how many rows count as its screen when an older server doesn't say the
 *  PTY's size. Something else may have sized it since, so then the replay is
 *  played into a bigger grid (replay.ts). */
const sizes = new Map<string, { cols: number; rows: number }>();
let lastSize = { cols: 100, rows: 40 };

export function noteSize(agentId: string, cols: number, rows: number) {
  sizes.set(agentId, { cols, rows });
  lastSize = { cols, rows };
}

/** The grid to size an agent's PTY to when nothing on screen sizes it. */
export function sizeFor(agentId: string): { cols: number; rows: number } {
  return sizes.get(agentId) ?? lastSize;
}

/** The screens the end of their output no longer adds up to (screenKept.ts). */
const kept = createKept(
  (opts) => new Terminal(opts),
  async (id) => {
    const all = await invoke<(Omit<History, "data"> & { data: string }) | null>("screen_history", { session: { Agent: id } });
    return all && { ...all, data: decode(all.data) };
  },
);
onAnySessionExit((session) => "Agent" in session && kept.drop(session.Agent));

/** The last rows of the agent's screen, trimmed; null when it has no live
 *  terminal to read. `unwrap`: a row the terminal wrapped joins the row
 *  before it, so a long command reads whole instead of split mid-word.
 *  `sure`: for a key about to be pressed, so it goes by nothing kept from
 *  before, and throws where the end of the output alone may not say it all.
 *  `whole`: from its very top, where a CLI with little to say yet says it,
 *  when an older server doesn't say how tall the PTY is. */
export async function readScreen(
  agent: Agent,
  maxBytes = 48_000,
  { unwrap = false, sure = false, whole = false }: { unwrap?: boolean; sure?: boolean; whole?: boolean } = {},
): Promise<string[] | null> {
  if (!agent.alive) {
    kept.drop(agent.id);
    return null;
  }
  const tail = await tailOutput({ Agent: agent.id }, maxBytes, null);
  if (!tail) return null;
  const drawn = await kept.read(agent.id, tail, maxBytes, unwrap, sure).catch((e) => {
    if (sure) throw e;
    return null;
  });
  if (drawn) return drawn;
  const make = (opts: ConstructorParameters<typeof Terminal>[0]) => new Terminal(opts);
  if (tail.cols && tail.rows) return replayScreen(make, tail.data, { cols: tail.cols, rows: tail.rows, exact: true }, unwrap);
  const size = sizes.get(agent.id) ?? lastSize;
  const rows = whole ? Math.max(size.rows, REPLAY_GRID.rows) : size.rows;
  return replayScreen(make, tail.data, { ...size, rows }, unwrap);
}

/** `choice` as the terminal has it now, or null when it no longer asks `q`:
 *  the agent may have moved on, or you answered in the terminal, since `q`
 *  was read. Throws when its screen can't be read for sure. */
export async function stillAsked(agent: Agent, q: Question, choice: Choice, opts: { unwrap?: boolean } = {}): Promise<Choice | null> {
  const lines = await readScreen(agent, undefined, { ...opts, sure: true }).catch(() => {
    throw new Error(`Couldn't check what ${agent.name} is asking now, so nothing was pressed. Answer it in its terminal.`);
  });
  return stillThere(lines && findQuestion(lines), q, choice);
}

/** Pick a choice by its number, as pressing the key in the terminal does,
 *  after checking the same question is still on screen. */
export async function answer(agent: Agent, q: Question, choice: Choice, opts: { unwrap?: boolean } = {}): Promise<void> {
  // The fresh copy, since a row choice's arrow keys count from wherever the
  // mark is now.
  const same = await stillAsked(agent, q, choice, opts);
  if (!same) throw new Error(`${agent.name} isn't asking that any more`);
  await sendChoice({ Agent: agent.id }, same);
  if (!same.stays) promptAnswered(agent);
}

/** Type what picks a choice: its key, or its arrow keys and Enter one at a
 *  time, so the CLI reads each as its own press. The question took them, so
 *  they aren't words left on the prompt line (typed.ts). */
export const sendChoice = (ref: SessionRef, choice: Choice): Promise<void> =>
  pressKeys(ref, choice.keys ?? [choice.key]).finally(() => "Agent" in ref && forgetKeys(ref.Agent));

/** Keys one at a time, each as its own press. */
export async function pressKeys(ref: SessionRef, keys: string[]): Promise<void> {
  for (const [n, k] of keys.entries()) {
    if (n) await new Promise((r) => setTimeout(r, 60));
    await sendInput(ref, k);
  }
}
