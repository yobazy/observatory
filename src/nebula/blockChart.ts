// A reply's chart (replyBlocks.ts): bars by default, or a line, of up to
// three series, on one scale. Pure: the Mac and the phone each draw it.

export interface Point {
  label: string;
  /** One per series; null where there's none. */
  values: (number | null)[];
  /** The same, as the reply wrote them: "191 s" keeps its one figure. */
  said: string[];
}
export interface Chart {
  kind: "chart";
  as: "bar" | "line";
  title: string;
  /** Names, when there's more than one. */
  series: string[];
  points: Point[];
  /** What goes round each number: "$", "%", " s". */
  unit: { before: string; after: string };
}

const NUMBER = /^([-+−]?)\s*([^\d\s.,+−-]{0,3})\s*([-−]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\s?)([^\d\s][^\d]{0,11})?$/u;
const NONE = /^(?:-|–|—|n\/a)$/i;
const MOST = { bar: 24, line: 120 };

interface Read {
  value: number;
  before: string;
  after: string;
  said: string;
}

function readNumber(s: string): Read | null {
  const m = NUMBER.exec(s.trim());
  if (!m || (m[1] && m[3])) return null;
  const value = Number(m[4].replace(/,/g, "") + (m[5] ?? ""));
  if (!Number.isFinite(value) || value > 1e15) return null;
  const minus = /[-−]/.test(m[1] + m[3]);
  const after = (m[7] ?? "").trim();
  const unit = after ? (m[6] ? " " : "") + after : "";
  return { value: minus && value ? -value : value, before: m[2], after: unit, said: `${minus ? "−" : ""}${m[2]}${m[4]}${m[5] ?? ""}${unit}` };
}

/** A line of a chart: its label, and the numbers after its last colon. */
const split = (line: string): [string, string[]] | null => {
  const m = /^\s*(?:[-*]\s+)?(.{1,80}):\s+(\S.*)$/.exec(line);
  return m ? [m[1].trim(), m[2].split(/\s*\|\s*|,\s+/).map((v) => v.trim())] : null;
};

export function readChart(lines: string[], how: string): Chart | null {
  const as = /^line\b/i.test(how) ? "line" : how === "" || /^bars?\b/i.test(how) ? "bar" : null;
  if (!as) return null;
  const isPoint = (l: string) => !!split(l)?.[1].every((v) => NONE.test(v) || readNumber(v));
  const isSeries = (l: string) => /^\s*series:\s/i.test(l) && !isPoint(l);
  let rest = lines;
  let title = "";
  if (!isPoint(rest[0]) && !isSeries(rest[0])) {
    title = rest[0].trim().replace(/^(\*\*|__)(.+)\1$/, "$2");
    rest = rest.slice(1);
  }
  let series: string[] = [];
  if (rest.length && isSeries(rest[0])) {
    series = split(rest[0])![1];
    rest = rest.slice(1);
  }
  const points: Point[] = [];
  let unit: Chart["unit"] | null = null;
  const many = Math.max(1, series.length);
  for (const line of rest) {
    const got = split(line);
    if (!got || got[1].length !== many) return null;
    const values: (number | null)[] = [];
    const said: string[] = [];
    for (const v of got[1]) {
      if (NONE.test(v)) {
        values.push(null);
        said.push("–");
        continue;
      }
      const n = readNumber(v);
      if (!n) return null;
      // One scale: numbers in two units can't share it.
      unit ??= { before: n.before, after: n.after };
      if (n.before !== unit.before || n.after.trim() !== unit.after.trim()) return null;
      values.push(n.value);
      said.push(n.said);
    }
    points.push({ label: got[0], values, said });
  }
  if (!unit || many > 3 || new Set(series).size < series.length || points.length > MOST[as] || points.length < (as === "line" ? 2 : 1)) return null;
  return { kind: "chart", as, title, series: series.length > 1 ? series : [], points, unit };
}

/** A round number up the chart's side: "$1,200", "−3%". */
export function withUnit(c: Pick<Chart, "unit">, v: number, decimals: number): string {
  const n = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${v < 0 ? "−" : ""}${c.unit.before}${n}${c.unit.after}`;
}

const span = (c: Chart): [number, number] => {
  const all = c.points.flatMap((p) => p.values.filter((v): v is number => v !== null));
  return [Math.min(...all), Math.max(...all)];
};

/** Where a bar starts and how long it is, as shares of the track, from a
 *  zero that every bar shares. */
export function barAt(c: Chart, v: number): { from: number; size: number; zero: number } {
  const [min, max] = span(c);
  const low = Math.min(0, min);
  const whole = Math.max(0, max) - low || 1;
  const zero = (0 - low) / whole;
  const size = Math.abs(v) / whole;
  return { from: v < 0 ? zero - size : zero, size, zero };
}

/** Round numbers up a line chart's side, the lowest and highest holding
 *  every point: three to six of them. */
export function ticksOf(c: Chart): { at: number[]; decimals: number } {
  let [min, max] = span(c);
  if (min === max) {
    const by = Math.abs(min) || 1;
    if (min > 0) min = 0;
    else if (max < 0) max = 0;
    else max = min + by;
  }
  // From zero, unless the line is a small wiggle far above it.
  if (min > 0 && min < max * 0.6) min = 0;
  if (max < 0 && max > min * 0.6) max = 0;
  const rough = (max - min) / 4;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * size).find((s) => s >= rough * 0.999)!;
  const low = Math.floor(min / step + 1e-9);
  const high = Math.ceil(max / step - 1e-9);
  const decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(size)) + (step / size === 2.5 ? 1 : 0)));
  return { at: Array.from({ length: high - low + 1 }, (_, i) => Number(((low + i) * step).toPrecision(12))), decimals };
}

/** The chart in a sentence, for a screen reader. */
export function sayChart(c: Chart): string {
  const names = c.series.length ? `, ${c.series.join(" and ")}` : "";
  const first = c.points[0];
  const last = c.points[c.points.length - 1];
  const of = (p: Point) => `${p.label}, ${p.said.join(" and ")}`;
  return `${c.as === "line" ? "Line" : "Bar"} chart${c.title ? `: ${c.title}` : ""}${names}. ${c.points.length} points, from ${of(first)} to ${of(last)}.`;
}
