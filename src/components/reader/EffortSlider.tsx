// The model menu's efforts (StripMenus.tsx) as one slider: a stop a level,
// weakest first, filled up to the one in use, and under them the line of the
// level pointed at (else the one in use). Click a stop or drag to one: it's
// picked when you let go. `from` is the first row's place among all the
// menu's rows, which the arrow keys move through.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/session/options/controls/NativeChatEffortSlider.tsx
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { OWN_EFFORT } from "../../nebula/stripMenus";
import type { Pickable } from "./StripMenus";

export function EffortSlider(p: { rows: Pickable[]; from: number; hover: number; onHover: (i: number) => void; onPick: (r: Pickable) => void }) {
  const stops = useRef<HTMLDivElement>(null);
  // The stop a drag is over; null when nothing is held.
  const [held, setHeld] = useState<number | null>(null);
  const now = p.rows.findIndex((r) => r.current);
  const at = held ?? now;
  const shown = p.rows[held ?? p.hover - p.from] ?? p.rows[now];
  const n = p.rows.length;
  const along = at < 0 ? 0 : ((at + 0.5) / n) * 100;

  const under = (e: PointerEvent) => {
    const r = stops.current!.getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
  };
  const hold = (i: number) => {
    setHeld(i);
    p.onHover(p.from + i);
  };
  // Let go outside the window, or the menu lost the pointer: nothing's picked.
  useEffect(() => {
    if (held === null) return;
    const drop = () => setHeld(null);
    window.addEventListener("pointercancel", drop);
    return () => window.removeEventListener("pointercancel", drop);
  }, [held]);

  return (
    <div className="strip-effort">
      <div className="strip-rail" aria-hidden>
        <div className="strip-fill" style={{ transform: `translateX(${along - 100}%)` }} />
      </div>
      <div
        ref={stops}
        className="strip-stops"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          hold(under(e));
        }}
        onPointerMove={(e) => held !== null && under(e) !== held && hold(under(e))}
        onPointerUp={(e) => {
          if (held === null) return;
          const r = p.rows[under(e)];
          setHeld(null);
          if (!r.current) p.onPick(r);
        }}
      >
        {p.rows.map((r, i) => (
          <button
            key={r.id}
            type="button"
            role="menuitemradio"
            aria-checked={r.current}
            aria-label={`${r.label}: ${r.line}`}
            tabIndex={-1}
            className={`strip-stop${p.from + i === p.hover ? " is-hover" : ""}${i <= at ? " is-on" : ""}${i === at ? " is-current" : ""}`}
            onMouseMove={() => p.from + i !== p.hover && p.onHover(p.from + i)}
            // A pointer's click was handled as it let go; this is a click
            // made by a screen reader or a script.
            onClick={(e) => e.detail === 0 && !r.current && p.onPick(r)}
          >
            {r.label}
          </button>
        ))}
      </div>
      {at >= 0 && <div className="strip-thumb" style={{ transform: `translateX(${along}%)` }} aria-hidden />}
      <div className="strip-effort-line">{shown ? shown.line : OWN_EFFORT}</div>
    </div>
  );
}
