// OpenCode's permission prompt, read off its screen. It draws the choices in
// a row and shows which one is current only by its background, so the screen
// readers (replay.ts, and the phone's screen.ts) put the usual mark on that
// one first (markPicked), while they still have the colours. OpenCode 1.19:
//
//   ┃  △ Permission required
//   ┃    # Shell command
//   ┃
//   ┃  $ touch proof.txt
//   ┃
//   ┃  ❯Allow once   Allow always   Reject
import type { Choice, Question } from "./question";

/** Its rows of choices. "Allow always" leads to the second. */
const ROWS = [
  ["Allow once", "Allow always", "Reject"],
  ["Confirm", "Cancel"],
];
const ROW = ROWS.map((labels) => new RegExp(`^\\s*┃\\s+${labels.map((l) => `(❯?)${l}`).join("\\s+")}(?:\\s|$)`));
const TITLE = /^\s*┃\s+△ (.+?)\s*$/;
/** Rows its hints take under the choices, and the most a prompt runs to. */
const UNDER = 6;
const TALLEST = 60;

/** A terminal cell, as xterm has it. */
type Cell = { getFgColor(): number; getBgColor(): number };

/** `text` with ❯ in the space before the choice OpenCode highlights, when it
 *  is one of its rows of choices. That one is lit in the colour of the bar at
 *  the row's start; the cells between them may not be drawn again with them,
 *  so their colours say nothing. `cell` gives a column's colours. */
export function markPicked(text: string, cell: (col: number) => Cell | undefined): string {
  const labels = ROWS[ROW.findIndex((r) => r.test(text))];
  if (!labels) return text;
  const bar = cell(text.indexOf("┃"))?.getFgColor();
  const lit = labels.map((l) => text.indexOf(l)).filter((at) => cell(at)?.getBgColor() === bar);
  if (lit.length !== 1 || text[lit[0] - 1] !== " ") return text;
  return `${text.slice(0, lit[0] - 1)}❯${text.slice(lit[0])}`;
}

/** The permission prompt at the bottom of a screen: its choices by ← and →
 *  from the current one, then Enter. Null without a mark: the keys to press
 *  can't be told then. */
export function openCodeAsk(lines: string[]): Question | null {
  let end = lines.length - 1;
  while (end >= 0 && !lines[end].replace(/┃/g, "").trim()) end--;
  let row = end;
  while (row >= 0 && end - row <= UNDER && !ROW.some((r) => r.test(lines[row]))) row--;
  const which = row < 0 ? -1 : ROW.findIndex((r) => r.test(lines[row]));
  if (which < 0) return null;
  const at = ROW[which].exec(lines[row])!.slice(1).indexOf("❯");
  if (at < 0) return null;
  let top = row - 1;
  while (top >= 0 && row - top <= TALLEST && !TITLE.test(lines[top])) {
    if (!/^\s*┃/.test(lines[top])) return null;
    top--;
  }
  const title = lines[top]?.match(TITLE)?.[1];
  if (!title) return null;
  // Everything between, as drawn: a wide window's side panel comes along,
  // since cutting it off could cut off part of what you're allowing.
  const detail = lines
    .slice(top + 1, row)
    .map((l) => l.replace(/^\s*┃ {0,2}/, "").trimEnd())
    .map((l) => l.replace(/^\s*# /, ""));
  while (detail.length && !detail[0]) detail.shift();
  while (detail.length && !detail[detail.length - 1]) detail.pop();
  const choices: Choice[] = ROWS[which].map((label, n) => ({
    key: String(n + 1),
    label,
    selected: n === at,
    keys: [...Array<string>(Math.abs(n - at)).fill(n > at ? "\x1b[C" : "\x1b[D"), "\r"],
    // It asks once more, and Cancel goes back to the first row.
    ...(label === "Allow always" || label === "Cancel" ? { stays: true } : {}),
  }));
  return { prompt: title, ...(detail.length ? { detail } : {}), about: detail.join("\n"), choices };
}
