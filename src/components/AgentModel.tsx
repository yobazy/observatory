// The agent, with its mark, and its model and effort: one selector in two
// halves. Your pet's box and a lead's settings have it.
import type { ComponentProps } from "react";
import { KIND_LABEL } from "../nebula/harnesses";
import type { AgentKind } from "../nebula/types";
import { AgentIcon } from "./AgentIcon";
import { StartModel } from "./StartModel";
import "./agentModel.css";

export function AgentModel({ kinds, onKind, label = "Agent", hint, ...model }: ComponentProps<typeof StartModel> & { kinds: AgentKind[]; onKind: (kind: AgentKind) => void; label?: string; hint?: string }) {
  return (
    <span className="agent-model">
      <span className="agent-model-kind">
        <AgentIcon agent={{ kind: model.kind, custom_harness: model.kind === "custom" ? "gemini" : null }} size={14} />
        <select aria-label={label} title={hint} value={model.kind} onChange={(e) => onKind(e.target.value as AgentKind)} disabled={model.disabled}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k === "custom" ? "Gemini" : KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <span className="start-model-caret" aria-hidden>
          ▾
        </span>
      </span>
      <StartModel {...model} />
    </span>
  );
}
