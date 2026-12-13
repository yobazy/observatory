// What a thread's terminal is asking (S78), read off its screen so the
// reader can answer it without the terminal: a question the desktop reads
// (question.ts, shared: a permission prompt, a numbered menu, plan approval,
// AskUserQuestion, an MCP server's row, the folder trust prompt), a y/n
// prompt, a menu it can't read, or anything else it waits on, with its last
// rows. And the grid its output was drawn for, since replaying it at another
// width garbles the very rows a question is read from. Pure, so its tests
// run under Node.
import type { AgentStatus } from "@shared/nebula/types";
import { findQuestion, lastRows, looksLikePicker, type Question } from "@shared/nebula/question";

/** While a thread waits on you its screen is read this often, for the
 *  question's buttons. */
export const WAITING_EVERY_MS = 1_500;

/** How often a thread's screen is read while it's in front (useScreen.ts
 *  stops it under another screen), or null for not at all: every moment
 *  while it waits on you, every `working` ms while it works (2 s for a
 *  thread's live line, 3 s where only a prompt nebula doesn't hear about is
 *  looked for), never otherwise. */
export function screenEvery(agent: { status: AgentStatus; alive: boolean } | undefined, working: number): number | null {
  if (agent?.status === "needs_feedback") return WAITING_EVERY_MS;
  return agent?.status === "running" && agent.alive ? working : null;
}

/** A screen as useScreen keeps it: whose it is (the machine, the thread,
 *  whether it's read now) and which visit read it. A visit starts each time
 *  reading starts: back in front, or another thread. */
export type KeptScreen = { key: string; visit: number; lines: string[] | null };

/** What useScreen hands back. Another thread's or machine's read never
 *  shows: undefined until its own first read. One an earlier visit read
 *  shows (so coming back from the terminal doesn't blank), but isn't
 *  `fresh`: its buttons wait for the first read since, as another question
 *  may be up by now (round 3 review). */
export function shownScreen(kept: KeptScreen | undefined, key: string, visit: number): { screen: string[] | null | undefined; fresh: boolean } {
  if (!kept || kept.key !== key) return { screen: undefined, fresh: false };
  return { screen: kept.lines, fresh: kept.visit === visit };
}

export type TerminalAsk =
  /** A question with choices, as the desktop reads one. */
  | { kind: "question"; q: Question }
  /** A yes-or-no prompt a line answers: `[y/N]`, `(y/n)`, `(yes/no)`. */
  | { kind: "yesno"; prompt: string; tail: string[]; yes: string; no: string }
  /** A menu it couldn't read: the arrow keys and Enter answer it. */
  | { kind: "menu"; tail: string[] }
  /** Anything else: what it last printed, and a line to type. */
  | { kind: "text"; tail: string[] };

const YESNO = /(?:\[\s*(y)(?:es)?\s*\/\s*(n)(?:o)?\s*\]|\(\s*(y)(?:es)?\s*\/\s*(n)(?:o)?\s*\))\s*[:?]?\s*$/i;

/** What the screen asks, or null for an empty one. */
export function readAsk(lines: string[]): TerminalAsk | null {
  const tail = lastRows(lines, 6);
  if (!tail.length) return null;
  const q = findQuestion(lines);
  if (q) return { kind: "question", q };
  if (looksLikePicker(lines)) return { kind: "menu", tail };
  const last = tail[tail.length - 1].trim();
  const m = YESNO.exec(last);
  if (m) {
    const full = /\(\s*yes\s*\/\s*no\s*\)|\[\s*yes\s*\/\s*no\s*\]/i.test(last);
    return { kind: "yesno", prompt: last, tail, yes: full ? "yes" : "y", no: full ? "no" : "n" };
  }
  return { kind: "text", tail };
}

/** The narrowest rule that's a CLI's frame rather than an agent's own line. */
const MIN_RULE = 40;
// Read as bytes (one character a byte), since that's what comes over the
// wire: ─ and ━ are E2 94 80 and E2 94 81 in UTF-8, ╭ ╮ ┌ ┐ E2 95 AD, E2 95
// AE, E2 94 8C, E2 94 90. A rule starts a line, after any colour.
const RULE = /(?:^|[\r\n]|\x1b\[1?G)(?:\x1b\[[\d;]*m)*((?:\xe2\x95\xad|\xe2\x94\x8c)?(?:\xe2\x94[\x80\x81]){20,}(?:\xe2\x95\xae|\xe2\x94\x90)?)/g;
const MOVE = /\x1b\[(\d+);(\d+)[Hf]/g;

/** The grid output was drawn for, as far as its bytes say: Claude Code and
 *  its kind draw their rules and boxes the full width from the left edge,
 *  so the last one gives the width; a full-screen program's cursor moves
 *  (since its last clear) give the height. Null where they don't say. */
export function guessSize(bytes: Uint8Array): { cols: number | null; rows: number | null } {
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  let cols: number | null = null;
  for (const m of data.matchAll(RULE)) if (m[1].length / 3 >= MIN_RULE) cols = m[1].length / 3;
  let rows: number | null = null;
  const clear = Math.max(data.lastIndexOf("\x1b[2J"), data.lastIndexOf("\x1b[H\x1b[J"));
  for (const m of data.slice(Math.max(0, clear)).matchAll(MOVE)) rows = Math.max(rows ?? 0, Number(m[1]));
  return { cols: cols && cols <= 400 ? cols : null, rows: rows && rows >= 10 && rows <= 200 ? rows : null };
}
