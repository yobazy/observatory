// A few numbers as bars, or as a line to read across. Every bar has its
// number; a line shows the one under the pointer, or under ← and →, and has
// a table of them all.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { barAt, sayChart, ticksOf, withUnit, type Chart } from "../../nebula/blockChart";
import { Words } from "./Words";

export function ChartBlock({ chart: c }: { chart: Chart }) {
  const [table, setTable] = useState(false);
  return (
    <section className="rb rb-chart" aria-label={c.title || "Chart"}>
      <header className="rb-head">
        {c.title && (
          <h5>
            <Words text={c.title} links />
          </h5>
        )}
        {c.as === "line" && (
          <button type="button" className="rb-toggle" aria-pressed={table} onClick={() => setTable(!table)}>
            Table
          </button>
        )}
      </header>
      {c.series.length > 0 && !table && (
        <ul className="rb-legend">
          {c.series.map((s, i) => (
            <li key={s} className={`is-s${i}`}>
              {s}
            </li>
          ))}
        </ul>
      )}
      {table ? <Numbers c={c} /> : c.as === "line" ? <Line c={c} /> : <Bars c={c} />}
    </section>
  );
}

function Bars({ c }: { c: Chart }) {
  // Each number at its bar's end, with room kept for the longest; with any
  // below zero they line up at the side instead.
  const room = Math.max(...c.points.flatMap((p) => p.said.map((v) => v.length))) * 7.2 + 14;
  const under = c.points.some((p) => p.values.some((v) => v !== null && v < 0));
  return (
    <div className={`rb-bars${under ? " is-both" : ""}`} role="table" aria-label={sayChart(c)} style={{ "--room": `${room}px` } as CSSProperties}>
      {c.points.map((p, i) => (
        <div key={i} className="rb-bar-row" role="row">
          <span className="rb-bar-label" role="rowheader" title={p.label}>
            {p.label}
          </span>
          <span className="rb-bar-set" role="cell">
            {p.values.map((v, j) => {
              const at = v === null ? null : barAt(c, v);
              return (
                <span key={j} className={`rb-bar is-s${j}`} title={c.series[j] ? `${c.series[j]}: ${p.said[j]}` : undefined}>
                  <span className="rb-track" style={under || !at ? undefined : { width: `calc((100% - var(--room)) * ${at.size})` }}>
                    {at && <span className={`rb-fill${v! < 0 ? " is-under" : ""}`} style={under ? { left: `${at.from * 100}%`, width: `${at.size * 100}%` } : { left: 0, width: "100%" }} />}
                  </span>
                  <span className="rb-value">
                    {c.series[j] && <span className="sr-only">{c.series[j]}: </span>}
                    {p.said[j]}
                  </span>
                </span>
              );
            })}
          </span>
        </div>
      ))}
    </div>
  );
}

function Numbers({ c }: { c: Chart }) {
  return (
    <div className="rb-scroll">
      <table className="rb-numbers">
        {c.series.length > 0 && (
          <thead>
            <tr>
              <td />
              {c.series.map((s) => (
                <th key={s} scope="col">
                  {s}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {c.points.map((p, i) => (
            <tr key={i}>
              <th scope="row">{p.label}</th>
              {p.said.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const HEIGHT = 190;
const TOP = 10;
const FOOT = 24;

function Line({ c }: { c: Chart }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [on, setOn] = useState<number | null>(null);
  // Read out for the arrow keys, not for a pointer passing over.
  const [keyed, setKeyed] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const { at: ticks, decimals } = useMemo(() => ticksOf(c), [c]);
  const names = ticks.map((t) => withUnit(c, t, decimals));
  const left = Math.max(...names.map((n) => n.length)) * 6.6 + 12;
  const right = 10;
  const last = c.points.length - 1;
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const x = (i: number) => left + (i / last) * Math.max(0, width - left - right);
  const y = (v: number) => TOP + (1 - (v - low) / (high - low)) * (HEIGHT - TOP - FOOT);
  // Labels along the foot, as many as fit, the last always among them.
  const wide = Math.max(...c.points.map((p) => Math.min(p.label.length, 14))) * 6.4 + 14;
  const every = Math.max(1, Math.ceil(((last + 1) * wide) / Math.max(1, width - left)));
  const step = (to: number) => setOn(Math.max(0, Math.min(last, to)));
  const point = on === null ? null : c.points[on];
  return (
    <>
      {/* Its own line over the plot, always there, so nothing moves. */}
      <p className="rb-readout" aria-live={keyed ? "polite" : "off"}>
        {point ? (
          <>
            <b>{point.label}</b>
            {point.said.map((v, j) => (
              <span key={j} className={c.series.length ? `is-s${j}` : ""}>
                {c.series[j] ? `${c.series[j]} ` : ""}
                {v}
              </span>
            ))}
          </>
        ) : (
          <>
            <b>{c.points[last].label}</b>
            <span>{c.points[last].said.map((v, j) => `${c.series[j] ? `${c.series[j]} ` : ""}${v}`).join(" · ")}</span>
          </>
        )}
      </p>
      <div
        ref={box}
        className="rb-plot"
        role="group"
        tabIndex={0}
        aria-label={`${sayChart(c)} Arrow keys step through it.`}
        style={{ height: HEIGHT } as CSSProperties}
        onPointerMove={(e) => {
          setKeyed(false);
          const r = e.currentTarget.getBoundingClientRect();
          // The text size setting zooms the column: back to its own pixels.
          const px = ((e.clientX - r.left) / (r.width || 1)) * width;
          step(Math.round(((px - left) / Math.max(1, width - left - right)) * last));
        }}
        onPointerLeave={() => setOn(null)}
        onBlur={() => setOn(null)}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
          const to = e.key === "ArrowLeft" ? (on ?? last + 1) - 1 : e.key === "ArrowRight" ? (on ?? -1) + 1 : e.key === "Home" ? 0 : e.key === "End" ? last : null;
          if (to === null) return;
          e.preventDefault();
          e.stopPropagation();
          setKeyed(true);
          step(to);
        }}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} aria-hidden>
            {ticks.map((t, i) => (
              <g key={t}>
                <line className={`rb-gridline${t === 0 ? " is-zero" : ""}`} x1={left} x2={width - right} y1={y(t)} y2={y(t)} />
                <text className="rb-tick" x={left - 8} y={y(t) + 4} textAnchor="end">
                  {names[i]}
                </text>
              </g>
            ))}
            {c.points.map((p, i) =>
              // One that would touch the last is left out.
              (last - i) % every === 0 && (i === last || x(i) + wide * 1.5 < x(last)) ? (
                <text key={i} className="rb-tick" x={x(i)} y={HEIGHT - 6} textAnchor={i === last ? "end" : i === 0 ? "start" : "middle"}>
                  {p.label.length > 14 ? `${p.label.slice(0, 13)}…` : p.label}
                </text>
              ) : null,
            )}
            {on !== null && <line className="rb-cross" x1={x(on)} x2={x(on)} y1={TOP} y2={HEIGHT - FOOT} />}
            {c.points[0].values.map((_, j) => (
              <g key={j} className={`rb-line is-s${j}`}>
                <path d={pathOf(c.points.map((p) => p.values[j]), x, y)} />
                {c.points.map((p, i) => {
                  const v = p.values[j];
                  // A number with none either side has no line to be on.
                  const alone = v !== null && (c.points[i - 1]?.values[j] ?? null) === null && (c.points[i + 1]?.values[j] ?? null) === null;
                  return v !== null && (i === (on ?? last) || alone) ? <circle key={i} cx={x(i)} cy={y(v)} r={4} /> : null;
                })}
              </g>
            ))}
          </svg>
        )}
      </div>
    </>
  );
}

/** The line through `values`, broken where one is missing. */
function pathOf(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): string {
  let d = "";
  values.forEach((v, i) => {
    if (v !== null) d += `${i && values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
  });
  return d;
}
