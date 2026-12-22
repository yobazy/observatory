// The Usage view's Limits card: when each usage limit resets, counting down
// (resets.ts). The plans' own numbers, the same read as the status bar's;
// Codex's from its session logs when its plan can't be read. A thread
// stopped at a limit adds its own line when it says when the limit lifts.
import { useEffect, useMemo, useState } from "react";
import { useAppState } from "../nebula/store";
import { useLimits } from "../nebula/limitsLoad";
import { harnessLabel } from "../nebula/status";
import { rateLimitHits } from "../nebula/statusHooksRunner";
import { NEAR_PERCENT, nearFirst, nextTick, resetRows, resetsIn } from "../nebula/resets";
import "./limits.css";

export function Limits() {
  const { usage, limits, agents } = useAppState();
  const { report: plans } = useLimits();
  const [now, setNow] = useState(() => Date.now());
  const rows = useMemo(() => {
    const hits = [
      // Held at a limit (limits.ts): "in 2 hours" counts from when its line
      // was read off the screen, not from when the turn began.
      ...Object.entries(limits).map(([id, l]) => ({ id, text: l.message, at: l.seenAt ?? l.since, hook: false })),
      ...rateLimitHits().map((h) => ({ id: h.agent, text: h.text, at: h.at, hook: true })),
    ].flatMap(({ id, text, at, hook }) => {
      const a = agents[id];
      // A failed turn's line stops counting once the thread has moved on.
      if (!a || (hook && a.status_changed_at > at)) return [];
      return [{ label: `${a.name} (${harnessLabel(a)})`, text, at }];
    });
    return nearFirst(resetRows(usage?.rateLimits, hits, now, plans));
  }, [usage, limits, agents, now, plans]);
  // Tick when the soonest countdown's shown minute (or hour) changes.
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), nextTick(rows.flatMap((r) => r.at ?? []), Date.now()));
    return () => clearTimeout(t);
  }, [rows, now]);
  if (!rows.length) return null;
  return (
    <section className="usage-card" aria-labelledby="limits-title">
      <header className="usage-card-head">
        <h2 id="limits-title">Limits</h2>
        <span className="usage-note">when each one resets</span>
      </header>
      <ul className="limit-rows">
        {rows.map((r) => (
          <li key={`${r.label}:${r.at}`} title={r.at === null ? undefined : new Date(r.at).toLocaleString()}>
            <span className="limit-name">{r.label}</span>
            {r.usedPercent !== undefined && <span className={`limit-used${r.usedPercent >= NEAR_PERCENT ? " is-near" : ""}`}>{r.usedPercent}% used</span>}
            <span className="limit-when">{r.at === null ? "" : resetsIn(r.at, now)}</span>
            {r.usedPercent !== undefined && (
              <span className={`limit-bar${r.usedPercent >= NEAR_PERCENT ? " is-near" : ""}`} aria-hidden>
                <span style={{ transform: `scaleX(${Math.min(1, r.usedPercent / 100)})` }} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
