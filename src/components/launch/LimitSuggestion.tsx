import { useEffect, useState } from "react";
import { limitAdvice, type Routed } from "../../nebula/limitRouting";
import { useLimits } from "../../nebula/limitsLoad";
import { providerName, resetTimes } from "../../nebula/planLimits";
import { nextTick } from "../../nebula/resets";
import type { AgentKind } from "../../nebula/types";

const routed = (k: AgentKind): k is Routed => k === "claude" || k === "codex";

/** Under New task's run line: its agent's plan is full or nearly, and the
 *  other one has room. One click starts this task there; the project's own
 *  agent stays as it is. */
export function LimitSuggestion({ kind, enabled, gemini, busy, onPick }: { kind: AgentKind; gemini: boolean; enabled: AgentKind[]; busy: boolean; onPick: (agent: AgentKind) => void }) {
  const limits = useLimits();
  const [tick, setTick] = useState(0);
  // The countdown moves on, and it goes once a reset has passed.
  useEffect(() => {
    const timer = setTimeout(() => setTick((t) => t + 1), Math.min(60_000, nextTick(resetTimes(limits.report), Date.now())));
    return () => clearTimeout(timer);
  }, [limits.report, tick]);
  if (limits.error || !routed(kind)) return null;
  const advice = limitAdvice(limits.report, kind, Date.now(), [...enabled.filter(routed), ...(gemini ? ["gemini" as const] : [])]);
  if (!advice) return null;
  const { agent, text } = advice;
  return (
    <p className="dialog-note limit-suggestion" role="status">
      <span>{text}</span>
      {agent && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onPick(agent === "gemini" ? "custom" : agent)}>
          Use {providerName(agent)} for this task
        </button>
      )}
    </p>
  );
}
