// A CSV or TSV file as a table, for the preview's grid (CsvView): its header,
// its rows, which columns hold numbers (set right-aligned, sorted as numbers),
// and how it sorts. Kept free of the app so its tests run under plain Node.
import Papa from "papaparse";

/** At most this many rows are shown; past it the grid says how many more. */
export const MAX_ROWS = 5000;

export interface Sheet {
  header: string[];
  rows: string[][];
  /** Rows past MAX_ROWS, not shown. */
  more: number;
  /** Columns whose every filled cell is a number. */
  numeric: boolean[];
  /** The first thing Papa Parse found wrong, if anything. */
  problem: string | null;
}

const NUMBER = /^-?[$€£]?\s?-?\d[\d,]*(\.\d+)?%?$/;

/** A cell as a number, for sorting: "$1,200.50" is 1200.5. */
export function numberOf(cell: string): number {
  return Number(cell.replace(/[$€£,%\s]/g, ""));
}

export function parseSheet(text: string, path: string): Sheet {
  const tsv = /\.tsv$/i.test(path);
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), {
    delimiter: tsv ? "\t" : "",
    skipEmptyLines: "greedy",
  });
  const all = parsed.data.filter((r) => Array.isArray(r));
  const [header = [], ...body] = all;
  const width = Math.max(header.length, ...body.slice(0, MAX_ROWS).map((r) => r.length));
  const pad = (r: string[]) => (r.length < width ? [...r, ...Array(width - r.length).fill("")] : r);
  const rows = body.slice(0, MAX_ROWS).map(pad);
  const numeric = Array.from({ length: width }, (_, c) => {
    const filled = rows.map((r) => r[c].trim()).filter(Boolean);
    return filled.length > 0 && filled.every((v) => NUMBER.test(v));
  });
  const problem = parsed.errors[0] ? `Row ${(parsed.errors[0].row ?? 0) + 1}: ${parsed.errors[0].message}` : null;
  return {
    header: pad(header).map((h, i) => h.trim() || `Column ${i + 1}`),
    rows,
    more: Math.max(0, body.length - MAX_ROWS),
    numeric,
    problem,
  };
}

/** Compare two cells of a column: as numbers when the column is numbers. */
export function compareCells(a: string, b: string, numeric: boolean): number {
  if (numeric) return (numberOf(a) || 0) - (numberOf(b) || 0);
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}
