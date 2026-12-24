import { useEffect, useState } from "react";
import type { AgentKind } from "../../nebula/types";
import { limitAdvice } from "../../nebula/limitRouting";
import { useLimits } from "../../nebula/limitsLoad";
import { providerName, resetTimes } from "../../nebula/planLimits";
import { nextTick } from "../../nebula/resets";

interface Props {
  kind: AgentKind;
  enabled: AgentKind[];
  busy: boolean;
  onPick: (agent: AgentKind) => void;
}

export function LimitSuggestion({ kind, enabled, busy, onPick }: Props) {
  const limits = useLimits();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setTick((t) => t + 1), Math.min(60_000, nextTick(resetTimes(limits.report), Date.now())));
    return () => clearTimeout(timer);
  }, [limits.report, tick]);
  if (limits.error || (kind !== "claude" && kind !== "codex") || !enabled.includes("claude") || !enabled.includes("codex")) return null;
  const advice = limitAdvice(limits.report, Date.now());
  if (!advice || advice.agent === kind) return null;
  const { agent } = advice;
  return (
    <p className="dialog-note" role="status">
      {advice.text}{" "}
      {agent && (
        <button type="button" className="btn" disabled={busy} onClick={() => onPick(agent)}>
          Use {providerName(agent)} for this task
        </button>
      )}
    </p>
  );
}
