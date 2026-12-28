// How wide a reply's table draws each column, by the longest cell in it.
// Pure, so its tests run under Node.
import type { Span } from "./markdown";

/** A letter at the size cells are drawn (T.small), and code's, a little over. */
const LETTER = 7.4;
const CODE = 8.6;
const PAD = 18;
const LEAST = 48;
/** Past this a cell wraps. */
const MOST = 210;

export function columnWidths(rows: Span[][][], scale = 1): number[] {
  const widths: number[] = [];
  for (const row of rows)
    row.forEach((cell, i) => {
      const long = cell.reduce((n, s) => n + s.text.length * (s.code ? CODE : LETTER), 0);
      widths[i] = Math.max(widths[i] ?? LEAST, Math.min(Math.ceil(long * scale) + PAD, MOST));
    });
  return widths;
}
