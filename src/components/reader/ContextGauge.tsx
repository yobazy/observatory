// How full the thread's context is, as a ring beside the reply box: from the
// newest request's size in its log (transcript_meter.rs), against the
// model's window (contextGauge.ts). Hovering opens a small card with the
// numbers; a click opens it too, and leaves your typing where it was.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/usage/NativeChatContextUsageRing.tsx
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { gauge, type TContext } from "../../nebula/contextGauge";
import { useThreadHealth } from "../../nebula/healthLoad";
import "./context.css";

const SIZE = 16;
const STROKE = 2;
const R = (SIZE - STROKE) / 2;
const LEN = 2 * Math.PI * R;
/** Long enough that a pointer crossing the ring on its way somewhere doesn't flash the card. */
const OPEN_MS = 150;
/** Long enough for the pointer to cross from the ring to the card. */
const CLOSE_MS = 100;

/** The ring, and its card while it's open. Draws again only when the
 *  transcript's count changes (its `context` keeps its object till then). */
export const ContextGauge = memo(function ContextGauge({ context, agent }: { context: TContext | undefined; agent: string }) {
  // The machine's own reading knows the model the thread asked for, which
  // can say 1M where the log's model id doesn't.
  const known = useThreadHealth(agent)?.context?.window ?? null;
  const g = useMemo(() => (context ? gauge(context, known) : null), [context, known]);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const after = (next: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), next ? OPEN_MS : CLOSE_MS);
  };
  const now = (next: boolean) => {
    window.clearTimeout(timer.current);
    setOpen(next);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Open from a click: a press anywhere else, or Esc, shuts it.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && now(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && now(false);
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  if (!g) return null;
  const filled = g.pct ?? 0;
  return (
    <span
      ref={root}
      className="rd-gauge-at"
      onPointerEnter={(e) => e.pointerType === "mouse" && after(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && after(false)}
    >
      <button
        type="button"
        className={`rd-gauge is-${g.level}${g.pct === null ? " is-unknown" : ""}`}
        aria-label={g.label}
        aria-expanded={open}
        aria-describedby={open ? `rd-gauge-card-${agent}` : undefined}
        // A readout: pressing it leaves the focus in the reply box.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => now(true)}
        onFocus={() => now(true)}
        onBlur={() => now(false)}
      >
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden>
          <circle className="rd-gauge-track" cx={SIZE / 2} cy={SIZE / 2} r={R} strokeWidth={STROKE} />
          {filled > 0 && (
            <circle
              className="rd-gauge-fill"
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              strokeWidth={STROKE}
              strokeDasharray={LEN}
              strokeDashoffset={LEN * (1 - filled / 100)}
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
            />
          )}
        </svg>
      </button>
      <span id={`rd-gauge-card-${agent}`} className="rd-gauge-card" role="tooltip" data-open={open || undefined} aria-hidden={!open}>
        <span className="rd-gauge-head">
          <span>Context</span>
          <span className="rd-gauge-nums">{g.readout}</span>
        </span>
        {g.pct !== null && (
          <span className={`rd-gauge-bar is-${g.level}`} aria-hidden>
            <span style={{ transform: `scaleX(${g.pct / 100})` }} />
          </span>
        )}
        <span className="rd-gauge-note">
          {g.pct === null ? "The model's window isn't known, so this is the count alone. " : ""}Estimated from the last response.
        </span>
      </span>
    </span>
  );
});
