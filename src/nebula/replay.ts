// The end of a session's output played into an off-screen xterm and read
// back as plain lines (screen.ts reads it from the daemon). Kept free of the
// app, with the xterm passed in, so its tests run under Node.
import type { Terminal } from "@xterm/xterm";
import { SCROLLBACK, screenStart } from "./tallPrompt.ts";
import { markPicked } from "./openCodeAsk.ts";
import { markStep } from "./claudeAsk.ts";

/** The smallest grid the output is played into. The PTY's real size isn't
 *  known here: another window, nebula's own TUI or a pane that has since
 *  changed may have sized it last. A grid narrower or shorter than the one
 *  the CLI drew for garbles its redraws (a tall permission prompt loses its
 *  choices), while a bigger one reads the same, so play into one at least
 *  as big as any real terminal. */
export const REPLAY_GRID = { cols: 400, rows: 120 };

type Term = Pick<Terminal, "write" | "buffer" | "dispose">;

/** The last `size.rows` rows of what `data` draws, trimmed, or more when a
 *  prompt taller than that has its top above them. `unwrap`: a row
 *  the terminal wrapped joins the row before it, so a long command reads
 *  whole instead of split mid-word. */
export async function replayScreen(
  make: (opts: { cols: number; rows: number; scrollback: number; allowProposedApi: boolean }) => Term,
  data: Uint8Array | string,
  size: { cols: number; rows: number },
  unwrap = false,
): Promise<string[]> {
  const term = make({
    cols: Math.max(size.cols, REPLAY_GRID.cols),
    rows: Math.max(size.rows, REPLAY_GRID.rows),
    scrollback: SCROLLBACK,
    allowProposedApi: true,
  });
  try {
    await played(term, data);
    return screenRows(term, size.rows, unwrap);
  } finally {
    term.dispose();
  }
}

/** Play `data` into `term`, and wait until it's drawn. */
export const played = (term: Pick<Terminal, "write">, data: Uint8Array | string): Promise<void> => new Promise((r) => term.write(data, r));

/** The last `height` rows `term` shows, as replayScreen gives them. */
export function screenRows(term: Pick<Terminal, "buffer">, height: number, unwrap = false): string[] {
  const buf = term.buffer.active;
  // The last screenful of rows, as the terminal has them; then, when
  // unwrapping, each wrapped row joins the one before it.
  const phys: { text: string; wrapped: boolean }[] = [];
  for (let i = 0; i < buf.length; i++) {
    const line = buf.getLine(i);
    phys.push({ text: markPicked(line?.translateToString(false) ?? "", (col) => line?.getCell(col)), wrapped: !!line?.isWrapped });
  }
  while (phys.length && !phys[phys.length - 1].text.trim()) phys.pop();
  markStep(phys.map((r) => r.text), (row, col) => buf.getLine(row)?.getCell(col)).forEach((text, n) => (phys[n].text = text));
  const lines: string[] = [];
  const start = screenStart(phys.map((r) => r.text), height);
  for (const [n, r] of phys.slice(start).entries()) {
    if (unwrap && r.wrapped && n > 0) lines[lines.length - 1] += r.text;
    else lines.push(r.text);
  }
  return lines.map((l) => l.trimEnd());
}
