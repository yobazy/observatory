// Whether what sits unsent on a terminal's prompt line can come over into
// the Read view's reply box. Claude Code folds a long paste into
// "[Pasted text #1 +40 lines]" and a pasted picture into "[Image #1]": the
// box can't hold what those stand for, and rubbing the line out to move it
// would lose them. So a line holding one stays where it is. Pure, so its
// tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/drafts/use-native-chat-terminal-draft-pickup.ts

/** A folded paste or a picture, as Claude Code ("[Pasted text #1 +40
 *  lines]", "[Image #1]") or Codex ("[Pasted Content 4096 chars]") draws it
 *  on its prompt line. */
const FOLDED = /\[Pasted text #\d+[^\]]*\]|\[Pasted\s+Content\s+\d+\s+chars\]|\[Image #\d+\]/;

/** A rule across the screen, as Claude Code draws above and below its input
 *  box; or the box's top or bottom edge in older versions. */
const RULE = /^\s*[╭╰]?[─━]{3,}[╮╯]?\s*$/;

/** The rows of the input box at the bottom of a screen: between its last
 *  two rules, or, with no box drawn, its last few rows. */
export function promptRows(screen: string[]): string[] {
  const rules: number[] = [];
  for (let i = screen.length - 1; i >= 0 && rules.length < 2; i--) if (RULE.test(screen[i])) rules.push(i);
  if (rules.length < 2) return screen.slice(-4);
  return screen.slice(rules[1] + 1, rules[0]);
}

/** The input box's mark at the left edge: Claude Code's `❯` or `>` (in its
 *  older box too), Codex's `›`. A draft's own lines are set in. */
const MARK = /^(│ ?)?[›❯>](\s|$)/;
/** Below its box a CLI draws only a few lines. */
const FOOTER = 12;
const lastRow = (rows: string[], is: RegExp) => rows.map((r) => is.test(r)).lastIndexOf(true);

/** The rows of the input box on a screen, or null when it can't be told. The
 *  lowest mark is the box, as the machine reads it (health/screen.rs): Codex
 *  may draw no rules around it, while its output has some. */
export function inputBox(screen: string[]): string[] | null {
  const at = lastRow(screen, MARK);
  if (at >= 0) {
    const end = screen.slice(at + 1).findIndex((r) => RULE.test(r));
    return screen.slice(at, end < 0 ? undefined : at + 1 + end);
  }
  // OpenCode's: a bar down its left side, closed by "╹▀▀▀".
  const foot = lastRow(screen, /^\s*╹▀/);
  if (foot > 0) {
    let top = foot;
    while (top > 0 && /^\s*┃/.test(screen[top - 1])) top--;
    if (top < foot) return screen.slice(top, foot);
  }
  // A tall draft's first row may be scrolled out of its box.
  const rows = screen.slice(0, lastRow(screen, /\S/) + 1);
  const low = lastRow(rows, RULE);
  return low >= rows.length - FOOTER && rows.filter((r) => RULE.test(r)).length >= 2 ? promptRows(rows) : null;
}

/** Whether `text` holds a folded paste or picture the box can't take. */
export function holdsFolded(text: string): boolean {
  return FOLDED.test(text);
}

/** Whether the unsent `line` (from the keys typed, typed.ts) may come over
 *  into the reply box: not when it, or the input box on the terminal's
 *  `screen` when that could be read, holds something folded. */
export function canPickUp(line: string, screen: string[] | null): boolean {
  if (holdsFolded(line)) return false;
  return !screen || !promptRows(screen).some(holdsFolded);
}

/** What the box says when it leaves the line in the terminal. */
export const LEFT_IN_TERMINAL = "What you typed in the terminal has a pasted block or picture in it, so it stays there. Send it from the terminal, or clear it there first.";
