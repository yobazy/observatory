// The Matrix's chart (S86): each scored open idea as a dot, value (reach ×
// impact × confidence) up and your effort across, both on log scales,
// split into Quick wins, Big bets, Fill-ins and Time sinks. A dot is in
// its project's color and carries its place in Do next; hover for its words
// and breakdown, click to select it in the list, or Tab to it: that selects it too, so ↵
// and the list's other keys (Matrix.tsx) work on it. Work in motion (S112) is a
// hollow ring in its project's color: value for the effort left. One due
// soon or overdue wears a thin outer ring in the deadline's color.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import { QUADRANT_HINT, QUADRANT_LABEL, effortLine, SCALES, type Quadrant } from "../nebula/rice";

export interface Point {
  id: string;
  value: number;
  effort: number;
  /** The project's hue; null for Unsorted. */
  hue: number | null;
  suggested: boolean;
  /** Its place in Do next, from 1; 0 for a ring. */
  rank: number;
  /** In motion (S112): drawn as a hollow ring, without a number. */
  ring?: boolean;
  /** Its deadline's push, drawn as an outer ring. */
  due?: "overdue" | "due soon" | null;
  text: string;
  project: string;
  quadrant: Quadrant;
  breakdown: string;
}

const W = 520;
const FULL = 400;
/** With next to nothing on it, a shorter chart. */
const SMALL = { height: 250, below: 4 };
const PAD = { left: 40, right: 10, top: 10, bottom: 34 };
const E = { min: 0.25 / 1.6, max: 4 * 1.6 };
const V = { min: 0.1, max: 40 };
const VALUE_TICKS = [0.25, 1, 5, 25];

const x = (effort: number) => PAD.left + (Math.log(effort / E.min) / Math.log(E.max / E.min)) * (W - PAD.left - PAD.right);
const y = (value: number, H: number) => H - PAD.bottom - (Math.log(Math.min(V.max, Math.max(V.min, value)) / V.min) / Math.log(V.max / V.min)) * (H - PAD.top - PAD.bottom);

/** A dot's width and a little air. */
const GAP = 22;

const LABELS: Record<Quadrant, string> = { quick: "Quick wins", bet: "Big bets", fill: "Fill-ins", sink: "Time sinks" };

/** How far across its effort column a run of dots may stand: short of the
 *  line between two columns, so none is drawn in another's quadrant. */
const ACROSS = x(Math.SQRT2) - x(1 / Math.SQRT2) - GAP;

/** Where each dot goes: dots in one effort column that would overlap stand
 *  side by side across it, closer the more there are, so each can be seen and hovered. */
function placed(points: Point[], H: number): (Point & { cx: number; cy: number })[] {
  const dots = points.map((p) => ({ ...p, cx: x(p.effort), cy: y(p.value, H) }));
  const columns = new Map<number, typeof dots>();
  for (const d of dots) columns.set(d.effort, [...(columns.get(d.effort) ?? []), d]);
  for (const column of columns.values()) {
    column.sort((a, b) => a.cy - b.cy);
    let run: typeof dots = [];
    const spread = () => run.forEach((d, i) => (d.cx += (i - (run.length - 1) / 2) * Math.min(GAP, ACROSS / Math.max(1, run.length - 1))));
    for (const d of column) {
      if (run.length && d.cy - run[run.length - 1].cy >= GAP) {
        spread();
        run = [];
      }
      run.push(d);
    }
    spread();
  }
  return dots;
}

/** A dot whose score changed glides from where it shows to its new place
 *  (FLIP on transforms): re-sorting the chart moves its element, which a
 *  CSS transition wouldn't survive. */
function useDotGlide(chart: RefObject<SVGSVGElement | null>, places: string) {
  const was = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    const el = chart.current;
    if (!el) return;
    const dots = [...el.querySelectorAll<SVGGElement>("[data-dot]")];
    // Reads first: where each shows now, a glide under way included.
    const shown = dots.map((g) => (g.getAnimations().length ? getComputedStyle(g).transform : null));
    const next = new Map<string, string>();
    dots.forEach((g, i) => {
      const to = g.style.transform;
      const from = shown[i] ?? was.current.get(g.dataset.dot!);
      next.set(g.dataset.dot!, to);
      if (!from || from === to || reducedMotion()) return;
      for (const a of g.getAnimations()) a.cancel();
      g.animate([{ transform: from }, { transform: to }], { duration: dur("ui"), easing: ease("snappy") });
    });
    was.current = next;
  }, [places]);
}

export function MatrixChart({
  points,
  split,
  selected,
  onSelect,
}: {
  points: Point[];
  split: { value: number; effort: number; median: boolean };
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const chart = useRef<SVGSVGElement>(null);
  const sx = x(effortLine(split.effort));
  const H = points.length < SMALL.below ? SMALL.height : FULL;
  const sy = y(split.value, H);
  const x0 = PAD.left;
  const x1 = W - PAD.right;
  const y0 = PAD.top;
  const y1 = H - PAD.bottom;
  // The counts are ideas to start; rings are already moving.
  const count = (q: Quadrant) => points.filter((p) => p.quadrant === q && !p.ring).length;
  const dots = placed(points, H);
  useDotGlide(chart, dots.map((d) => `${d.id}@${d.cx},${d.cy}`).join(" "));
  const tip = dots.find((d) => d.id === hover);
  const quads: { q: Quadrant; rx: number; ry: number; w: number; h: number; tx: number; ty: number; anchor: "start" | "end" }[] = [
    { q: "quick", rx: x0, ry: y0, w: sx - x0, h: sy - y0, tx: x0 + 10, ty: y0 + 18, anchor: "start" },
    { q: "bet", rx: sx, ry: y0, w: x1 - sx, h: sy - y0, tx: x1 - 10, ty: y0 + 18, anchor: "end" },
    { q: "fill", rx: x0, ry: sy, w: sx - x0, h: y1 - sy, tx: x0 + 10, ty: y1 - 10, anchor: "start" },
    { q: "sink", rx: sx, ry: sy, w: x1 - sx, h: y1 - sy, tx: x1 - 10, ty: y1 - 10, anchor: "end" },
  ];
  const splitWhy = split.median ? "the median of what's scored" : `value ${split.value} and an hour or two, until six are scored`;

  return (
    <div className="mx-chart" onMouseLeave={() => setHover(null)}>
      <svg ref={chart} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`The matrix: ${points.length} scored ideas, value against effort`}>
        {quads.map((r) => (
          <g key={r.q} className={`mx-quad q-${r.q}`}>
            <rect x={r.rx} y={r.ry} width={Math.max(0, r.w)} height={Math.max(0, r.h)}>
              <title>{`${LABELS[r.q]}: ${QUADRANT_HINT[r.q]}. Split at ${splitWhy}.`}</title>
            </rect>
            <text x={r.tx} y={r.ty} textAnchor={r.anchor} className="mx-quad-label">
              {LABELS[r.q]}
              <tspan className="mx-quad-count" dx="6">
                {count(r.q)}
              </tspan>
            </text>
          </g>
        ))}
        <line className="mx-split" x1={sx} x2={sx} y1={y0} y2={y1} />
        <line className="mx-split" x1={x0} x2={x1} y1={sy} y2={sy} />
        {VALUE_TICKS.map((v) => (
          <text key={v} className="mx-tick" x={x0 - 6} y={y(v, H) + 3.5} textAnchor="end">
            {v === 0.25 ? "¼" : v}
          </text>
        ))}
        {SCALES.effort.map((s) => (
          <text key={s.value} className="mx-tick" x={x(s.value)} y={y1 + 14} textAnchor="middle">
            {s.chip}
          </text>
        ))}
        <text className="mx-axis" x={x1} y={H - 3} textAnchor="end">
          your time →
        </text>
        <text className="mx-axis" transform={`translate(11 ${y0}) rotate(-90)`} textAnchor="end">
          {H === FULL ? "value: reach × impact × confidence →" : "value →"}
        </text>
        {/* Rings first, so a numbered dot over one stays on top. */}
        {[...dots].sort((a, b) => Number(!!b.ring) - Number(!!a.ring)).map((d) => (
          <g
            key={d.id}
            data-dot={d.id}
            className={`mx-dot${d.ring ? " is-ring" : ""}${d.hue === null ? " is-unsorted" : ""}${d.suggested ? " is-suggested" : ""}${d.id === selected ? " is-selected" : ""}${d.id === hover ? " is-hover" : ""}`}
            style={{ transform: `translate(${d.cx}px, ${d.cy}px)`, ...(d.hue === null ? {} : ({ "--pc": d.hue } as React.CSSProperties)) }}
            onMouseEnter={() => setHover(d.id)}
            onClick={() => onSelect(d.id)}
            onFocus={() => {
              setHover(d.id);
              onSelect(d.id);
            }}
            onBlur={() => setHover((h) => (h === d.id ? null : h))}
            role="button"
            tabIndex={0}
            aria-pressed={d.id === selected}
            aria-label={d.ring ? `In motion: ${d.text}: ${d.breakdown}` : `${d.rank}. ${d.text}: ${d.breakdown}`}
          >
            {d.due && <circle className={`mx-due-ring is-${d.due === "overdue" ? "overdue" : "soon"}`} r={(d.ring ? 7.5 : d.rank <= 9 ? 10 : 7) + 4} />}
            <circle r={d.ring ? 7.5 : d.rank <= 9 ? 10 : 7} />
            {!d.ring && d.rank <= 9 && (
              <text y="3.8" textAnchor="middle">
                {d.rank}
              </text>
            )}
          </g>
        ))}
      </svg>
      {tip && (
        <div
          className={`mx-tip${tip.cx > W * 0.6 ? " is-left" : ""}${tip.cy < H * 0.3 ? " is-below" : ""}`}
          style={{ left: `${(tip.cx / W) * 100}%`, top: `${(tip.cy / H) * 100}%` }}
          role="tooltip"
        >
          <span className="mx-tip-text">{tip.text}</span>
          <span className="mx-tip-meta">
            {tip.project} · {QUADRANT_LABEL[tip.quadrant]}
            {tip.suggested ? " · suggested" : ""}
            {tip.due ? ` · ${tip.due}` : ""}
          </span>
          <span className="mx-tip-sum">{tip.breakdown}</span>
        </div>
      )}
    </div>
  );
}
