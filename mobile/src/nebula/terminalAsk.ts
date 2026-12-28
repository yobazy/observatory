// What a thread's terminal is asking (S78), read off its screen so the
// reader can answer it without the terminal: a question the desktop reads
// (question.ts, shared: a permission prompt, a numbered menu, plan approval,
// AskUserQuestion, an MCP server's row, the folder trust prompt), a y/n
// prompt, a menu it can't read, or anything else it waits on, with its last
// rows. And the grid its output was drawn for, since replaying it at another
// width garbles the very rows a question is read from. Calm-down round 1:
// a list a newer Claude Code draws with no numbers, moved through with
// ↑/↓ and ticked with space, is read here too (`listed`), so it comes up
// as buttons instead of its raw rows. Pure, so its tests run under Node.
import type { AgentStatus } from "@shared/nebula/types";
import { findQuestion, lastRows, looksLikePicker, type Choice, type Question } from "@shared/nebula/question";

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

/** The second look at a question that came up while a thread works. */
export const CONFIRM_MS = 400;

/** How soon to read a working thread's screen again, asked after each read:
 *  CONFIRM_MS when a question has just come up, so its buttons take the
 *  reply box's place without another whole wait, null for as usual. */
export function confirmSoon(): (lines: string[] | null) => number | null {
  let last: string | null = null;
  return (lines) => {
    const ask = lines && readAsk(lines);
    const now = ask?.kind === "question" ? JSON.stringify(ask) : null;
    const isNew = now !== null && now !== last;
    last = now;
    return isNew ? CONFIRM_MS : null;
  };
}

/** A screen as useScreen keeps it: whose it is (the machine, the thread,
 *  whether it's read now) and which visit read it. A visit starts each time
 *  reading starts: back in front, or another thread. */
export type KeptScreen<T = string[]> = { key: string; visit: number; lines: T | null };

/** What useScreen hands back. Another thread's or machine's read never
 *  shows: undefined until its own first read. One an earlier visit read
 *  shows (so coming back from the terminal doesn't blank), but isn't
 *  `fresh`: its buttons wait for the first read since, as another question
 *  may be up by now (round 3 review). */
export function shownScreen<T = string[]>(kept: KeptScreen<T> | undefined, key: string, visit: number): { screen: T | null | undefined; fresh: boolean } {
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
  const q = findQuestion(lines) ?? listed(lines);
  if (q) return { kind: "question", q };
  // A picker it can't read (radio marks, notes under rows): its footer
  // says ↑/↓ moves through it, so the keys answer it, not a typed line.
  if (looksLikePicker(lines) || tail.slice(-3).some((l) => NAV.test(l))) return { kind: "menu", tail };
  const last = tail[tail.length - 1].trim();
  const m = YESNO.exec(last);
  if (m) {
    const full = /\(\s*yes\s*\/\s*no\s*\)|\[\s*yes\s*\/\s*no\s*\]/i.test(last);
    return { kind: "yesno", prompt: last, tail, yes: full ? "yes" : "y", no: full ? "no" : "n" };
  }
  return { kind: "text", tail };
}

/** A picker's own footer: how to move and tick in it. */
const NAV = /↑\s*\/\s*↓|\bto navigate\b|\bspace to toggle\b|(?:⇆|↑↓) select\b/i;
/** A row's tick box, before its label: ☐ ☒ or [ ] [x]. (◯ ○ ◉ ● are a
 *  radio list's marks, picked with Enter, not ticked: not read here.) */
const TICK = /^(?:(☐)|([☒✔✓])|\[([ xX✔✓])\])\s+(.+)$/;
const MARK = /^[❯›▶]\s*/;
/** A form's tabs, one per question: "←  ☐ Tabs  ✔ Submit  →". */
const TABS = /^←.*→$/;
/** A row that opens a line for your own answer. */
const OWN = /^(?:other\b|type something)/i;

/** A list with no numbers above a footer that says ↑/↓ moves through it:
 *  rows with a box to tick, then maybe a row or two without (Next,
 *  Submit), one of them marked as the current one, every row's label in
 *  the same column. A row with a box is ticked with space and the question
 *  stays up; one without is picked with Enter, and stays up too when it's
 *  Next or there are tabs (another question follows). Each is reached by
 *  arrow keys from the mark. Anything less sure (a line in the rows'
 *  column that has no box above the last box, radio marks, no mark) is
 *  null, which leaves the Keys. */
export function listed(lines: string[]): Question | null {
  const raw = lines.map((l) =>
    l
      .replace(/^[│┃|]/, "")
      .replace(/[│┃|]\s*$/, "")
      .trimEnd(),
  );
  let end = raw.length - 1;
  while (end >= 0 && !raw[end].trim()) end--;
  let foot = -1;
  for (let i = end; i >= 0 && end - i < 3; i--) if (NAV.test(raw[i])) foot = i;
  if (foot < 0) return null;
  const col = (l: string) => l.search(/[^\s❯›▶]/);
  const boxed = (t: string) => TICK.test(t.replace(MARK, ""));
  const rows: { text: string; marked: boolean; col: number }[] = [];
  let i = foot - 1;
  // Up from the footer: rows without a box (Next) only until the first
  // box; from there, only boxes, with no gap, up to the first that isn't.
  let inBoxes = false;
  for (let blanks = 0; i >= 0; i--) {
    const l = raw[i];
    const t = l.trim();
    if (!t) {
      if (inBoxes) break;
      if (rows.length && ++blanks > 1) break;
      continue;
    }
    const box = boxed(t);
    if (inBoxes && !box) break;
    if (box) inBoxes = true;
    blanks = 0;
    rows.unshift({ text: t, marked: MARK.test(t), col: col(l) });
  }
  if (!inBoxes || rows.length < 2 || rows.filter((r) => r.marked).length !== 1) return null;
  if (rows[0].col < 1 || rows.some((r) => r.col !== rows[0].col)) return null;
  // Tabs above: another question (or the review step) follows this one.
  const form = raw.slice(Math.max(0, i - 12), i + 1).some((l) => TABS.test(l.trim()));
  const mark = rows.findIndex((r) => r.marked);
  const choices: Choice[] = rows.map((r, n) => {
    const t = r.text.replace(MARK, "");
    const box = t.match(TICK);
    const step = n > mark ? "\x1b[B" : "\x1b[A";
    const moves = Array<string>(Math.abs(n - mark)).fill(step);
    const label = box ? box[4] : t;
    return {
      key: String(n + 1),
      label,
      selected: n === mark,
      keys: [...moves, box ? " " : "\r"],
      ...(box ? { checked: !!box[2] || (box[3] !== undefined && box[3] !== " ") } : {}),
      ...(box || form || /^next\b/i.test(label) ? { stays: true } : {}),
      ...(box && OWN.test(label) ? { typed: true } : {}),
    };
  });
  // The question: the paragraph above the list.
  const above: string[] = [];
  for (; i >= 0 && above.length < 4; i--) {
    const t = raw[i].trim();
    if (!t) {
      if (above.length) break;
      continue;
    }
    above.unshift(t);
  }
  return { prompt: above.join(" "), choices };
}

/** One key hint: a key's name, "to", what it does ("Esc to cancel",
 *  "↑/↓ to navigate", "Tab/Arrow keys to navigate"). */
const HINT = /^(?:[↑↓←→]+(?:\s*\/\s*[↑↓←→]+)*|esc|enter|return|⏎|tab|shift\+tab|space|backspace|ctrl\+\S+|\S+\/arrow keys|arrow keys|n)\s+to\s+[a-z][a-z ]*\.?$/i;

/** Whether a line is only key hints, joined by · or a comma: the buttons
 *  say all that. A prompt's own words ("Press Enter to continue", "Not
 *  enough disk space to continue") are never one. */
export const isHintLine = (line: string) => {
  const parts = line
    .trim()
    .split(/\s*·\s*|,\s+/)
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => HINT.test(p));
};

/** What a question is about, without the rules a CLI draws round a command:
 *  on a card, three lines of one were a name, a note and a rule, and never
 *  the command itself. On a card without its blank lines too. */
export function shownDetail(detail: string[], compact: boolean): string {
  const rows = detail.filter((l) => !/^\s*[─━╌╍┄┅┈┉]{3,}\s*$/.test(l));
  return (compact ? rows.filter((l) => l.trim()) : rows).join("\n").trim();
}

/** A prompt's last rows for its box: without key hints, and on a card
 *  only the last three. */
export function shownTail(tail: string[], compact: boolean): string {
  const rows = tail.filter((l) => !isHintLine(l));
  return (compact ? rows.filter((l) => l.trim()).slice(-3) : rows).join("\n").trim();
}

/** The narrowest rule that's a CLI's frame rather than an agent's own line. */
const MIN_RULE = 40;
/** Wider than any pane. */
const MOST_COLS = 400;
// Read as bytes (one character a byte), since that's what comes over the
// wire: ─ and ━ are E2 94 80 and E2 94 81 in UTF-8, ╭ ╮ ┌ ┐ E2 95 AD, E2 95
// AE, E2 94 8C, E2 94 90; ╌, which Claude Code draws round a command, is E2
// 95 8C. A rule starts a line, after any colour, or a jump to a line's first
// column, as a CLI that draws in place starts all of its. The rest of its line
// comes with it: Claude Code writes the thread's name into its bottom rule
// ("────Fix login ─"), jumping to each word's column.
const RULE = /(?:^|[\r\n]|\x1b\[1?G|\x1b\[\d*(?:;1?)?H)(?:\x1b\[[\d;]*[mK])*((?:\xe2\x95\xad|\xe2\x94\x8c)?(?:(?:\xe2\x94[\x80\x81]){20,}|(?:\xe2\x95\x8c){20,})(?:\xe2\x95\xae|\xe2\x94\x90)?)((?:\x1b\[[\d;]*[mGK]|[^\x00-\x1f])*)/g;
/** What a full-width line ends in: ─ ━ ╮ ┐ ╌. */
const RULE_END = /(?:\xe2\x94[\x80\x81\x90]|\xe2\x95[\xae\x8c])$/;
const MOVE = /\x1b\[(\d+);(\d+)[Hf]/g;
/** A title or a link (skipped whole), a jump, any other sequence, a line's end,
 *  or words. */
const PART = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b\[([\d;?]*)[ -/]*([@-~])|\x1b[^[\]]?|[\r\n]|[^\x00-\x1f\x7f]+/g;

/** The furthest column drawn in place: jumped to, or reached by the words
 *  after a jump, which a program that places its rows never runs past the
 *  edge. Words that follow a line's end may wrap, so they say nothing. */
function furthest(s: string): number {
  let most = 0;
  let col: number | null = null;
  for (const [part, args, kind] of s.matchAll(PART)) {
    if (kind === "H" || kind === "f" || kind === "G") {
      const to = Number(args.split(";")[kind === "G" ? 0 : 1] || 1);
      // A move past the edge stops at it: some CLIs send one to get there.
      col = to <= MOST_COLS ? to - 1 : null;
      if (col !== null) most = Math.max(most, to);
    } else if (kind === "C" && col !== null) col += Number(args || 1);
    else if (kind === "D" && col !== null) col = Math.max(0, col - Number(args || 1));
    else if (part === "\r" || part === "\n") col = null;
    else if (col !== null && part[0] !== "\x1b") {
      // One column a character, an emoji two.
      col += part.replace(/[\x80-\xbf]/g, "").length + (part.match(/\xf0\x9f/g)?.length ?? 0);
      if (col <= MOST_COLS) most = Math.max(most, col);
    }
  }
  return most;
}

/** How wide a rule is, with what's written into it: null when it doesn't
 *  end in the rule again, as then it doesn't say where the edge is. */
function ruleWidth(dashes: string, rest: string): number | null {
  let col = dashes.length / 3;
  let last = dashes;
  for (const [part, to, kind] of rest.matchAll(/\x1b\[([\d;]*)([mGK])|[^\x1b]+/g)) {
    if (kind === "G") col = Number(to || 1) - 1;
    if (kind) continue;
    // One column a character: the bytes that only continue one don't count.
    col += part.replace(/[\x80-\xbf]/g, "").length;
    if (part.trim()) last = part.trimEnd();
  }
  return RULE_END.test(last) ? col : null;
}

/** The grid output was drawn for, as far as its bytes say: Claude Code and
 *  its kind draw their rules and boxes the full width from the left edge,
 *  so the last one gives the width; a full-screen program's cursor moves
 *  (since its last clear) give the height. Null where they don't say, and
 *  for a width it has since drawn past (the pane was made wider). `past`: the
 *  furthest column it drew to, which its width is at least. */
export function guessSize(bytes: Uint8Array): { cols: number | null; rows: number | null; past: number } {
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  let cols: number | null = null;
  let at = 0;
  for (const m of data.matchAll(RULE)) {
    const width = ruleWidth(m[1], m[2]);
    if (width && width >= MIN_RULE) [cols, at] = [width, m.index + m[0].length];
  }
  if (cols && furthest(data.slice(at)) > cols) cols = null;
  let rows: number | null = null;
  const clear = Math.max(data.lastIndexOf("\x1b[2J"), data.lastIndexOf("\x1b[H\x1b[J"));
  for (const m of data.slice(Math.max(0, clear)).matchAll(MOVE)) rows = Math.max(rows ?? 0, Number(m[1]));
  return { cols: cols && cols <= MOST_COLS ? cols : null, rows: rows && rows >= 10 && rows <= 200 ? rows : null, past: furthest(data) };
}
