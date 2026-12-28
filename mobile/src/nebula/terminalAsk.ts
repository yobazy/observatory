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
 *  the command itself. On a card one blank line at
 *  most: with none, a note under a command read as more of it. */
const FRAME = /^\s*[─━╌╍┄┅┈┉]{3,}\s*$/;

/** The CLI's own words over what it asks about ("Bash command", and what it's
 *  for), apart from the thing itself: the rows over its first rule, else a
 *  first one set off by a blank line. Unsure, there's no head: a command is
 *  never read as words. */
export function detailHead(detail: string[]): { head: string[]; rest: string[] } {
  const rule = detail.findIndex((l) => FRAME.test(l));
  const n = rule >= 0 ? rule : detail.length > 2 && detail[0].trim() && !detail[1].trim() ? 1 : 0;
  const rest = detail.slice(n);
  if (n > 4 || !rest.some((l) => l.trim() && !FRAME.test(l))) return { head: [], rest: detail };
  return { head: detail.slice(0, n).map((l) => l.trim()).filter(Boolean), rest };
}

export function shownDetail(detail: string[], compact: boolean): string {
  const rows = detail.filter((l) => !FRAME.test(l));
  return (compact ? rows.filter((l, i) => l.trim() || rows[i - 1]?.trim()) : rows).join("\n").trim();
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
const COLUMN = /\x1b\[(?:\d+;)?(\d+)[HfG]/g;
/** The furthest column jumped to. A move past the edge stops at it: some CLIs
 *  send one to get there. */
const furthest = (s: string) => [...s.matchAll(COLUMN)].reduce((n, m) => (Number(m[1]) <= MOST_COLS ? Math.max(n, Number(m[1])) : n), 0);

/** A title, a link or the like (skipped whole), any other sequence, a line's
 *  end, or words. */
const PART = /\x1b[\]P_^X][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b\[([0-?]*)[ -/]*([@-~])|\x1b[^[]?|[\r\n]|[^\x00-\x1f\x7f]+/g;
/** Characters two columns wide: an emoji, or East Asian (U+3000 to U+9FFF,
 *  Hangul, full-width forms), by their first bytes. */
const WIDE = /\xf0\x9f|[\xe3-\xe9][\x80-\xbf]{2}|[\xeb-\xec][\x80-\xbf]{2}|\xef\xbc[\x80-\xbf]/g;

/** Whether `s` can have been drawn `cols` wide, by what comes after each jump.
 *  Words that run past the edge wrap onto the rows below, as Claude Code lets a
 *  paragraph do; but a program that places its rows knows how many that
 *  takes. Where its next jump is to a row the words had spilled onto, or what
 *  spilled is a row's own padding, the edge was further out, and replayed at
 *  `cols` the end of that row would be written over and lost. */
function fits(s: string, cols: number): boolean {
  let row = 0;
  // Null after a line's end: where that leaves it isn't known.
  let col: number | null = null;
  let from = 0;
  let padded = false;
  const spilled = () => row > from && padded;
  for (const [part, args, kind] of s.matchAll(PART)) {
    if (kind === "H" || kind === "f") {
      const [r, c] = args.split(";").map((n) => Number(n || 1));
      if (spilled() || (r > from && r <= row)) return false;
      if ((c ?? 1) > cols && (c ?? 1) <= MOST_COLS) return false;
      [row, from, col, padded] = [r || 1, r || 1, Math.min(c ?? 1, cols) - 1, false];
    } else if (kind === "G") {
      const c = Number(args || 1);
      if (c > cols && c <= MOST_COLS) return false;
      if (col !== null) col = Math.min(c, cols) - 1;
    } else if (kind === "d") {
      const r = Number(args || 1);
      if (spilled() || (r > from && r <= row)) return false;
      [row, from, padded] = [r, r, false];
    } else if (kind === "C" && col !== null) col = Math.min(cols - 1, col + Number(args || 1));
    else if (kind === "D" && col !== null) col = Math.max(0, col - Number(args || 1));
    else if (part === "\r" || part === "\n") {
      if (spilled()) return false;
      col = null;
    } else if (col !== null && part[0] !== "\x1b") {
      const at: number = col + part.replace(/[\x80-\xbf]/g, "").length + (part.match(WIDE)?.length ?? 0);
      // A row filled to its edge hasn't wrapped yet.
      const down = Math.max(0, Math.ceil(at / cols) - 1);
      row += down;
      col = at - down * cols;
      if (col < cols) padded = part.endsWith("  ");
    }
  }
  return !spilled();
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
 *  furthest column it jumped to, which its width is at least; `takes`: whether
 *  what it drew fits a width known some other way. */
export function guessSize(bytes: Uint8Array): { cols: number | null; rows: number | null; past: number; takes: (cols: number) => boolean } {
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  let cols: number | null = null;
  let at = 0;
  for (const m of data.matchAll(RULE)) {
    const width = ruleWidth(m[1], m[2]);
    // The last thing sent may be a rule still being drawn.
    if (cols && m.index + m[0].length === data.length) continue;
    if (width && width >= MIN_RULE) [cols, at] = [width, m.index + m[0].length];
  }
  if (cols && !fits(data.slice(at), cols)) cols = null;
  let rows: number | null = null;
  const clear = Math.max(data.lastIndexOf("\x1b[2J"), data.lastIndexOf("\x1b[H\x1b[J"));
  for (const m of data.slice(Math.max(0, clear)).matchAll(MOVE)) rows = Math.max(rows ?? 0, Number(m[1]));
  return { cols: cols && cols <= MOST_COLS ? cols : null, rows: rows && rows >= 10 && rows <= 200 ? rows : null, past: furthest(data), takes: (n) => fits(data, n) };
}
