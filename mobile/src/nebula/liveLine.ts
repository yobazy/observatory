// What a working thread's terminal shows right now, said in a line for the
// reader (round 1 of the phone's improvements): the CLI's spinner ("✻
// Running the tests… (38s · esc to interrupt)" → "Running the tests…",
// 38s) and the last line it printed above its input box, with the box, its
// hints and the rules left out. So a glance at the thread shows what the
// agent is doing without opening the terminal. Read off the lines screen.ts
// plays its output into; pure, so its tests run under Node.
import { lastRows } from "@shared/nebula/question";

export interface LiveLine {
  /** The spinner's words. */
  busy: string | null;
  /** How long the spinner says it's been going: "38s", "1m 3s". */
  took: string | null;
  /** The last thing it printed. */
  line: string | null;
}

/** Claude Code's spinner, a glyph and a word ending in "…", then its
 *  "(38s · ↓ 1.2k tokens · esc to interrupt)". */
const SPINNER = /^[·✢✳✶✻✽*•◦]\s+(\S[^(]*?…?)\s*(?:\(([^)]*)\))?\s*$/;
/** Codex's: "• Working (12s • esc to interrupt)". Any line saying how to interrupt. */
const INTERRUPT = /\b(esc|ctrl\+c) to (interrupt|stop|cancel)\b/i;
/** The input box's line, empty or holding what you've typed but not sent. */
const INPUT = /^[>›❯▌]( |$)/;
/** The CLIs' furniture under and around the input box. */
const CHROME = [
  /^[─━═┄┈\-_\s]+$/,
  /\? for shortcuts|shift\+tab|bypass permissions|auto-accept|accept edits|plan mode on|ctrl\+[a-z] to |⏵⏵|tab to (cycle|toggle)|\/help for help|⏎ send|context left|tokens? used/i,
  INPUT,
];
/** Its mode line, at the very foot: while it works it can also say how to
 *  interrupt ("⏵⏵ bypass permissions on · esc to interrupt"), or only that
 *  when no mode is on: a spinner says what it's doing first. */
const MODE = /⏵⏵|⏸|shift\+tab|\? for shortcuts|^(?:esc|ctrl\+c) to (?:interrupt|stop|cancel)\b/i;
/** A command that has printed nothing yet. */
const SILENT = /^Running…$/;
/** The input box's top rule, with the thread's name written into it. Told
 *  from the whole line: lastRows takes the rule off and leaves the name. */
const NAMED_RULE = /^\s*─{3,}.*─\s*$/;
const LONG = 160;
/** Rows read: the whole of a 40-row screen, so a long todo list under the
 *  spinner doesn't push it out of reach (round 3). */
const ROWS = 40;
/** A todo list's row: Claude Code's ☐ ☒ (older) and ◻ ◼ (newer), with
 *  ✓ ✔ ☑ ■ □ for done ones. ✓ and ✔ also start a test runner's lines, so
 *  those count only beside a row only a todo list has. */
const TODO = /^(?:⎿\s*)?[☐☒☑◻◼□■✓✔]\s/;
const TODO_ONLY = /^(?:⎿\s*)?[☐☒◻◼]\s/;

/** Which rows are a todo list: runs of todo rows holding one only a list
 *  has. A run starts again at a ⎿, which begins each block of output. */
function todoRows(rows: string[]): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && TODO.test(rows[j]) && (j === i || !rows[j].startsWith("⎿"))) j++;
    if (j > i && rows.slice(i, j).some((r) => TODO_ONLY.test(r))) for (let k = i; k < j; k++) out.add(k);
    i = Math.max(j, i + 1);
  }
  return out;
}

const tidy = (s: string) =>
  s
    .replace(/^[⎿⏺●•◦└├│]+\s*/, "")
    .replace(/\s+/g, " ")
    .trim();

/** How long, out of the spinner's brackets: "38s", "1m 3s". */
const tookOf = (inside: string | undefined) => inside?.split(/\s*[·•|]\s*/).find((p) => /^\d+(?:h|m|s)(?: ?\d+(?:m|s))*$/.test(p.trim()))?.trim() ?? null;

/** The spinner's words and time when row `r` is a working line. */
function spinnerOf(r: string): { busy: string | null; took: string | null } | null {
  const spin = SPINNER.exec(r);
  if (spin && (spin[1].endsWith("…") || INTERRUPT.test(r))) return { busy: tidy(spin[1]), took: tookOf(spin[2]) };
  if (INTERRUPT.test(r) && !MODE.test(r)) return { busy: tidy(r.split("(")[0]) || null, took: tookOf(/\(([^)]*)\)/.exec(r)?.[1]) };
  return null;
}

/** What the screen says it's doing; nulls where it doesn't say. The
 *  spinner is found first, over every row: under it Claude Code may show
 *  its todo list, a tip, the input box and a custom status line, none of
 *  them what it printed. What it printed is the last row above the
 *  spinner, or above the input box's furniture when there's no spinner,
 *  a todo list's rows passed over either way. A command still silent has
 *  printed nothing, and what came before it is old. */
export function readLive(lines: string[]): LiveLine {
  const rows = lastRows(
    lines.filter((l) => !NAMED_RULE.test(l)),
    ROWS,
  ).map((r) => r.trim());
  const todo = todoRows(rows);
  let at = rows.length;
  let spun: ReturnType<typeof spinnerOf> = null;
  for (let i = rows.length - 1; i >= 0 && !spun; i--) {
    spun = spinnerOf(rows[i]);
    if (spun) at = i;
  }
  // No spinner: what's under the input box is its hints and status line.
  if (!spun) for (let i = rows.length - 1; i >= 0 && at === rows.length; i--) if (INPUT.test(rows[i])) at = i;
  let line: string | null = null;
  for (let i = at - 1; i >= 0 && !line; i--) {
    const r = rows[i];
    if (SILENT.test(tidy(r))) break;
    if (todo.has(i) || spinnerOf(r) || MODE.test(r) || CHROME.some((re) => re.test(r))) continue;
    const said = tidy(r);
    if (said) line = said.length > LONG ? `${said.slice(0, LONG - 1)}…` : said;
  }
  return { busy: spun?.busy ?? null, took: spun?.took ?? null, line };
}
