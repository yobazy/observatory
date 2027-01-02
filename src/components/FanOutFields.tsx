// New task's fan-out fields (LaunchDialog.tsx): which agents, how many times
// each, and the worktrees that makes (fanout.ts).
import type { Dispatch, SetStateAction } from "react";
import { KIND_LABEL } from "../nebula/status";
import type { AgentKind } from "../nebula/types";

export function FanOutFields({
  enabled,
  kinds,
  setKinds,
  copies,
  setCopies,
  attempts,
  max,
}: {
  enabled: AgentKind[];
  kinds: AgentKind[];
  setKinds: Dispatch<SetStateAction<AgentKind[]>>;
  copies: number;
  setCopies: (n: number) => void;
  attempts: { kind: AgentKind; branch: string }[];
  max: number;
}) {
  return (
    <>
      <div className="field">
        <span className="field-label" id="fan-agents">
          Agents
        </span>
        <div className="chips" role="group" aria-labelledby="fan-agents">
          {enabled.map((k) => {
            const on = kinds.includes(k);
            return (
              <button
                type="button"
                key={k}
                role="checkbox"
                aria-checked={on}
                className={`chip${on ? " is-on" : ""}`}
                onClick={() => setKinds((ks) => (on ? ks.filter((x) => x !== k) : [...ks, k]))}
              >
                {KIND_LABEL[k]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="field">
        <span className="field-label" id="fan-copies">
          Each
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="fan-copies">
          {[1, 2, 3].map((n) => (
            <button
              type="button"
              key={n}
              role="radio"
              aria-checked={copies === n}
              className={copies === n ? "is-on" : ""}
              onClick={() => setCopies(n)}
            >
              {n === 1 ? "Once" : `${n} times`}
            </button>
          ))}
        </div>
      </div>
      <p className="dialog-note fan-note">
        {attempts.length > max
          ? `That's ${attempts.length} attempts; ${max} is the most at once.`
          : attempts.length
            ? `${attempts.length} ${attempts.length === 1 ? "worktree" : "worktrees"}: ${attempts.map((a) => a.branch).join(", ")}. Compare them when they're done and keep the best.`
            : "Pick at least one agent."}
      </p>
    </>
  );
}
