// Settings › Notifications' day strip on the desktop (S135), as the phone
// draws it (S108, mobile's QuietStrip.tsx): a strip of the day from 6 PM,
// quiet hours as a night band with a moon and stars, each check-in a small
// sun on a stem, the morning brief a sunrise where it's sent, and the hours
// along the ground. Quiet hours' two edges are handles, dragged in 15-minute
// steps and saved once when let go; focused, the arrow keys move one a step
// (Shift, an hour). The time math is the shared nebula/quietStrip.ts; the
// time inputs under it in SettingsNotify.tsx stay for typing a time.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { minutesOf, type PushPrefs } from "../nebula/pushPrefs";
import { clockWords, dragTo, hourLabels, nightBands, nudge, STARS, stripSpan, stripTimes, xOf } from "../nebula/quietStrip";
import "./quietStrip.css";

type Edge = "from" | "to";
type Edges = Record<Edge, number>;

/** The sky's height, over the ground where the hours are (20, in CSS). */
const SKY = 92;
/** Night is drawn dark in every theme, as the phone draws it. */
const NIGHT = "#0a0e22";
const MOONLIGHT = "#efeadf";
/** How far dusk and dawn fade into the night band. */
const FADE = 18;
const KEYS = { from: "quietFrom", to: "quietTo" } as const;

/** The strip for `p`; `children` sit beside its legend (the typed times). */
export function QuietStrip({
  p,
  disabled,
  h24,
  onSave,
  children,
}: {
  p: PushPrefs;
  disabled?: boolean;
  h24: boolean;
  onSave(key: "quietFrom" | "quietTo", clock: number): void;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // Where the edges are while one is dragged, until it's saved.
  const [edges, setEdges] = useState<Edges | null>(null);
  // The edge held, and the strip's length frozen while it is, so the hours don't slide under the pointer.
  const [held, setHeld] = useState<{ edge: Edge; span: number } | null>(null);
  const saved: Edges = { from: minutesOf(p.quietFrom)!, to: minutesOf(p.quietTo)! };
  const now = edges ?? saved;
  const t = stripTimes(p, now);
  const span = held?.span ?? stripSpan(t);
  const x = (clock: number) => xOf(clock, span, width);
  const other = (edge: Edge): Edge => (edge === "from" ? "to" : "from");

  const handle = (edge: Edge): HandleProps => ({
    edge,
    clock: now[edge],
    other: now[other(edge)],
    x: x(now[edge]),
    span,
    width,
    label: edge === "from" ? "Quiet hours start" : "Quiet hours end",
    words: clockWords(now[edge], h24),
    disabled: !!disabled,
    held: held?.edge === edge,
    onGrab: () => setHeld({ edge, span }),
    onStep: (clock) => setEdges((e) => ({ ...(e ?? saved), [edge]: clock })),
    onDrop: (clock) => {
      setHeld(null);
      setEdges(null);
      if (clock !== null && clock !== saved[edge]) onSave(KEYS[edge], clock);
    },
    onAdjust: (dir, steps) => {
      let clock = now[edge];
      for (let i = 0; i < steps; i++) clock = nudge(clock, dir, now[other(edge)]);
      onSave(KEYS[edge], clock);
    },
  });

  const bands = nightBands(t.quiet, span);
  const moonBand = bands.reduce<(typeof bands)[number] | null>((a, b) => (!a || b.end - b.start > a.end - a.start ? b : a), null);
  const px = (s: number) => (s / span) * width;
  const describe = [
    t.quiet ? `Quiet hours ${clockWords(t.quiet.from, h24)} to ${clockWords(t.quiet.to, h24)}` : "Quiet hours off",
    t.checkIns.length ? `Check-ins at ${t.checkIns.map((c) => clockWords(c.clock, h24)).join(" and ")}` : "No check-ins",
    t.brief === null ? "Morning brief off" : `Morning brief at ${clockWords(t.brief, h24)}`,
  ].join(". ");
  const labels = hourLabels(span, width, h24);

  return (
    <div className={`quiet-strip${disabled ? " is-off" : ""}`}>
      <div className="quiet-strip-box" ref={box} style={{ height: SKY + 20 }}>
        <div className="quiet-strip-sky" style={{ height: SKY }} role="img" aria-label={describe}>
          {width > 0 && (
            <svg width={width} height={SKY} aria-hidden>
              <defs>
                <linearGradient id="quiet-dusk">
                  <stop offset="0" stopColor={NIGHT} stopOpacity="0" />
                  <stop offset="1" stopColor={NIGHT} />
                </linearGradient>
                <linearGradient id="quiet-dawn">
                  <stop offset="0" stopColor={NIGHT} />
                  <stop offset="1" stopColor={NIGHT} stopOpacity="0" />
                </linearGradient>
              </defs>
              {bands.map((b, i) => (
                <Night key={i} start={px(b.start)} end={px(b.end)} dusk={b.start > 0} dawn={b.end < span} span={span} width={width} moon={b === moonBand} />
              ))}
              {t.brief !== null && <Sunrise x={x(t.brief)} words={`Morning brief at ${clockWords(t.brief, h24)}`} />}
              {t.checkIns.map((c) => (
                <Sun key={c.clock} x={x(c.clock)} faded={c.quiet} words={`Check-in at ${clockWords(c.clock, h24)}${c.quiet ? ", held to the end of quiet hours" : ""}`} />
              ))}
            </svg>
          )}
        </div>
        <div className="quiet-strip-ground" aria-hidden>
          {width > 0 &&
            labels.map((l, i) => (
              <span
                key={l.s}
                className="quiet-strip-hour"
                style={i === 0 ? { left: 6 } : i === labels.length - 1 && l.s === span ? { right: 6 } : { left: px(l.s) - 24, width: 48, textAlign: "center" }}
              >
                {l.label}
              </span>
            ))}
        </div>
        {width > 0 && t.quiet && (
          <>
            <Handle {...handle("from")} />
            <Handle {...handle("to")} />
          </>
        )}
        {held && (
          <span className="quiet-strip-bubble" style={{ left: Math.min(Math.max(x(now[held.edge]) - 40, -4), width - 76) }} aria-hidden>
            <b>{clockWords(now[held.edge], h24)}</b>
          </span>
        )}
      </div>
      <div className="quiet-under">
        <div className="quiet-strip-legend" aria-hidden>
          <Key mark={<i className="quiet-key-moon" />} text="Quiet hours" />
          <Key mark={<i className="quiet-key-sun" />} text="Check-ins" off={!t.checkIns.length} />
          <Key mark={<i className="quiet-key-rise" />} text="Morning brief" off={t.brief === null} />
        </div>
        {children}
      </div>
    </div>
  );
}

/** One stretch of night: the band, a fade into it either side, the stars
 *  that fall in it (fixed to the sky, so moving an edge uncovers more), and
 *  the moon over the longest stretch. */
function Night({ start, end, dusk, dawn, span, width, moon }: { start: number; end: number; dusk: boolean; dawn: boolean; span: number; width: number; moon: boolean }) {
  const w = end - start;
  return (
    <g>
      {dusk && <rect x={start - FADE} y={0} width={FADE} height={SKY} fill="url(#quiet-dusk)" />}
      {dawn && <rect x={end} y={0} width={FADE} height={SKY} fill="url(#quiet-dawn)" />}
      <rect x={start} y={0} width={w} height={SKY} fill={NIGHT} />
      {STARS.map((s, i) => {
        const sx = (s.s / span) * width;
        if (sx < start + 3 || sx > end - 3) return null;
        return <circle key={i} className={i % 4 === 0 ? "quiet-star is-twinkling" : "quiet-star"} cx={sx} cy={6 + s.y * (SKY - 24)} r={s.r} opacity={s.r > 1 ? 0.8 : 0.5} />;
      })}
      {moon && w > 36 && (
        <g transform={`translate(${start + w / 2} 22)`}>
          <circle r={8} fill={MOONLIGHT} />
          <circle cx={4} cy={-2.5} r={7} fill={NIGHT} />
        </g>
      )}
    </g>
  );
}

/** A check-in: a small sun with its rays, on a stem down to the ground. */
function Sun({ x, faded, words }: { x: number; faded: boolean; words: string }) {
  return (
    <g className="quiet-sun" transform={`translate(${x} 21)`} opacity={faded ? 0.35 : 1}>
      <title>{words}</title>
      <line y1={13} y2={SKY} className="quiet-sun-stem" />
      <circle r={13} className="quiet-sun-halo" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((r) => (
        <line key={r} y1={-11.5} y2={-7.5} transform={`rotate(${r})`} className="quiet-sun-ray" />
      ))}
      <circle r={5} className="quiet-sun-disc" />
    </g>
  );
}

/** The brief: a sun half up from the ground, with its glow. */
function Sunrise({ x, words }: { x: number; words: string }) {
  return (
    <g className="quiet-rise" transform={`translate(${x} ${SKY})`}>
      <title>{words}</title>
      <circle r={32} opacity={0.1} />
      <circle r={20} opacity={0.18} />
      <circle r={10} />
    </g>
  );
}

function Key({ mark, text, off }: { mark: ReactNode; text: string; off?: boolean }) {
  return (
    <span className={`quiet-key${off ? " is-off" : ""}`}>
      {mark}
      {text}
    </span>
  );
}

interface HandleProps {
  edge: Edge;
  clock: number;
  other: number;
  x: number;
  span: number;
  width: number;
  label: string;
  words: string;
  disabled: boolean;
  held: boolean;
  onGrab(): void;
  onStep(clock: number): void;
  /** The clock it was let go on, or null when it didn't move. */
  onDrop(clock: number | null): void;
  onAdjust(dir: 1 | -1, steps: number): void;
}

/** One edge of quiet hours: a line through the sky with a knob, a slider
 *  to the keyboard and to VoiceOver. */
function Handle(props: HandleProps) {
  const drag = useRef<{ x: number; grabbed: number; last: number } | null>(null);
  const down = (e: PointerEvent<HTMLSpanElement>) => {
    if (props.disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = { x: e.clientX, grabbed: props.clock, last: props.clock };
    props.onGrab();
  };
  const move = (e: PointerEvent<HTMLSpanElement>) => {
    const d = drag.current;
    if (!d) return;
    const next = dragTo({ grabbed: d.grabbed, dx: e.clientX - d.x, width: props.width, span: props.span, other: props.other, last: d.last });
    if (next !== d.last) {
      d.last = next;
      props.onStep(next);
    }
  };
  const up = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    props.onDrop(d.last !== d.grabbed ? d.last : null);
  };
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (props.disabled) return;
    const dir = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    props.onAdjust(dir, e.shiftKey ? 4 : 1);
  };
  return (
    <span
      className={`quiet-handle${props.held ? " is-held" : ""}`}
      style={{ left: props.x - 14 }}
      role="slider"
      tabIndex={props.disabled ? -1 : 0}
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={24 * 60 - 1}
      aria-valuenow={props.clock}
      aria-valuetext={props.words}
      aria-disabled={props.disabled || undefined}
      title={`${props.label}: ${props.words}`}
      data-edge={props.edge}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={keys}
    >
      <i className="quiet-handle-line" />
      <i className="quiet-handle-knob" />
    </span>
  );
}
