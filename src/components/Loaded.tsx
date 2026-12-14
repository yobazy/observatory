// A list or pane loading (loading.ts has the timings): nothing for 120ms,
// then its skeleton at the content's size, a spinner on it only if it takes
// past 300ms (and then for 300ms at least), then the content crossfading
// in. The region that stays carries aria-busy; the bars are hidden from
// screen readers, and the spinner says "Loading".
import { useEffect, useRef, useState } from "react";
import { loadPhase, nextPhaseAt, type LoadPhase } from "../nebula/loading";

/** How long after loading the content counts as fresh: what fades it in. */
const FRESH_MS = 400;

/** What to show while `loading`, and whether the content has only just
 *  come after a wait (`fresh`, for its fade, so a later tab switch or
 *  filter doesn't fade it again). A second load starts it over. */
export function useLoadPhase(loading: boolean): { phase: LoadPhase; fresh: boolean } {
  const t = useRef<{ start: number | null; done: number | null; shown: number | null }>({ start: loading ? Date.now() : null, done: null, shown: null });
  const now = Date.now();
  if (loading && (t.current.start === null || t.current.done !== null)) t.current = { start: now, done: null, shown: null };
  if (!loading && t.current.start !== null && t.current.done === null) t.current.done = now;
  const { start, done } = t.current;
  const phase = start === null ? "content" : loadPhase(start, now, done);
  if (phase === "content" && start !== null && t.current.shown === null) t.current.shown = now;
  const fresh = t.current.shown !== null && now - t.current.shown < FRESH_MS;
  const [, tick] = useState(0);
  useEffect(() => {
    const at = start === null ? null : phase === "content" ? (fresh ? t.current.shown! + FRESH_MS : null) : nextPhaseAt(start, Date.now(), done);
    if (at === null) return;
    const timer = window.setTimeout(() => tick((n) => n + 1), Math.max(0, at - Date.now()));
    return () => window.clearTimeout(timer);
  });
  return { phase, fresh };
}

/** A list's place while it loads, for `phase` from useLoadPhase: blank,
 *  then its skeleton, then a spinner on it. */
export function Pending({ phase, rows, lines = 2 }: { phase: LoadPhase; rows: number; lines?: number }) {
  return (
    <div className={`skeleton${phase === "blank" ? " is-blank" : ""}`}>
      <div aria-hidden>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="skeleton-row">
            {Array.from({ length: lines }, (_, j) => (
              <span key={j} className="skeleton-line" style={{ width: `${j ? 55 + ((i * 17) % 30) : 70 + ((i * 11) % 25)}%` }} />
            ))}
          </div>
        ))}
      </div>
      {phase === "spinner" && <span className="skeleton-spin" role="status" aria-label="Loading" />}
    </div>
  );
}
