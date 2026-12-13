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
/** The CLIs' furniture under and around the input box. */
const CHROME = [
  /^[─━═┄┈\-_\s]+$/,
  /\? for shortcuts|shift\+tab|bypass permissions|auto-accept|accept edits|plan mode on|ctrl\+[a-z] to |⏵⏵|tab to (cycle|toggle)|\/help for help|⏎ send|context left|tokens? used/i,
  // The input box's line, empty or holding what you've typed but not sent.
  /^[>›❯▌]( |$)/,
];
const LONG = 160;

const tidy = (s: string) =>
  s
    .replace(/^[⎿●•◦└├│]+\s*/, "")
    .replace(/\s+/g, " ")
    .trim();

/** How long, out of the spinner's brackets: "38s", "1m 3s". */
const tookOf = (inside: string | undefined) => inside?.split(/\s*[·•|]\s*/).find((p) => /^\d+(?:h|m|s)(?: ?\d+(?:m|s))*$/.test(p.trim()))?.trim() ?? null;

/** What the screen says it's doing; nulls where it doesn't say. */
export function readLive(lines: string[]): LiveLine {
  const rows = lastRows(lines, 18).map((r) => r.trim());
  let busy: string | null = null;
  let took: string | null = null;
  let line: string | null = null;
  for (let i = rows.length - 1; i >= 0 && !line; i--) {
    const r = rows[i];
    const spin = SPINNER.exec(r);
    if (spin && (spin[1].endsWith("…") || INTERRUPT.test(r))) {
      if (busy === null) {
        busy = tidy(spin[1]);
        took = tookOf(spin[2]);
      }
      continue;
    }
    if (INTERRUPT.test(r)) {
      if (busy === null) {
        busy = tidy(r.split("(")[0]) || null;
        took = tookOf(/\(([^)]*)\)/.exec(r)?.[1]);
      }
      continue;
    }
    if (CHROME.some((re) => re.test(r))) continue;
    const said = tidy(r);
    if (said) line = said.length > LONG ? `${said.slice(0, LONG - 1)}…` : said;
  }
  return { busy, took, line };
}
