// A list or pane loading: its skeleton at the content's size at once, a
// spinner over it only if it takes past 300ms (and then for 300ms at
// least), then the content crossfading in (loading.ts has the timings).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadPhase, nextPhaseAt } from "../nebula/loading";

/** What to show while `loading`: "skeleton", "spinner" or "content". */
export function useLoadPhase(loading: boolean) {
  const start = useRef<number | null>(loading ? Date.now() : null);
  const done = useRef<number | null>(null);
  // Content that was never waited for comes in without a fade.
  const waited = useRef(loading);
  if (loading && start.current === null) {
    start.current = Date.now();
    done.current = null;
    waited.current = true;
  }
  if (!loading && start.current !== null && done.current === null) done.current = Date.now();
  const [, tick] = useState(0);
  const phase = start.current === null ? "content" : loadPhase(start.current, Date.now(), done.current);
  useEffect(() => {
    if (start.current === null) return;
    const at = nextPhaseAt(start.current, Date.now(), done.current);
    if (at === null) return;
    const t = window.setTimeout(() => tick((n) => n + 1), at - Date.now());
    return () => window.clearTimeout(t);
  });
  return { phase, waited: waited.current };
}

/** A list's place while it loads, for `phase` from useLoadPhase: its
 *  skeleton, with a spinner on it after 300ms. */
export function Pending({ phase, rows, lines }: { phase: string; rows: number; lines?: number }) {
  return (
    <div className="skeleton" aria-busy="true">
      <SkeletonRows rows={rows} lines={lines} />
      {phase === "spinner" && <span className="skeleton-spin" role="status" aria-label="Loading" />}
    </div>
  );
}

/** `children` once loaded; until then `skeleton`, with a spinner on it
 *  after 300ms. */
export function Loaded({ loading, skeleton, children }: { loading: boolean; skeleton: ReactNode; children: ReactNode }) {
  const { phase, waited } = useLoadPhase(loading);
  if (phase !== "content")
    return (
      <div className="skeleton" aria-busy="true">
        {skeleton}
        {phase === "spinner" && <span className="skeleton-spin" role="status" aria-label="Loading" />}
      </div>
    );

  return waited ? <div className="loaded-in">{children}</div> : <>{children}</>;
}

/** Grey bars where `rows` rows of a list will be, `lines` lines each. */
export function SkeletonRows({ rows, lines = 2 }: { rows: number; lines?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-row">
          {Array.from({ length: lines }, (_, j) => (
            <span key={j} className="skeleton-line" style={{ width: `${j ? 55 + ((i * 17) % 30) : 70 + ((i * 11) % 25)}%` }} />
          ))}
        </div>
      ))}
    </>
  );
}
