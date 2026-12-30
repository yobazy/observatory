// The agent, with its mark, and its model and effort: one selector in two
// halves. Your pet's box and a lead's settings have it.
import type { ComponentProps } from "react";
import { KIND_LABEL } from "../nebula/harnesses";
import type { AgentKind } from "../nebula/types";
import { taskLabel, type GeminiTask } from "../nebula/gemini";
import { GeminiModel } from "./launch/RunLine";
import { AgentIcon } from "./AgentIcon";
import { StartModel } from "./StartModel";
import "./agentModel.css";

export function AgentModel({ gemini, kinds, onKind, label = "Agent", hint, ...model }: ComponentProps<typeof StartModel> & { gemini?: GeminiTask; kinds: AgentKind[]; onKind: (kind: AgentKind) => void; label?: string; hint?: string }) {
  return (
    <span className="agent-model">
      <span className="agent-model-kind">
        <AgentIcon agent={{ kind: model.kind, custom_harness: gemini && model.kind === "custom" ? "gemini" : null }} size={14} />
        <select aria-label={label} title={hint} value={model.kind} onChange={(e) => onKind(e.target.value as AgentKind)} disabled={model.disabled}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {gemini ? taskLabel(k) : KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <span className="start-model-caret" aria-hidden>
          ▾
        </span>
      </span>
      {gemini && model.kind === "custom" ? (
        <GeminiModel task={gemini} picked={model.picked.model} onPick={(id) => model.onPick({ model: id })} disabled={!!model.disabled} />
      ) : <StartModel {...model} />}
    </span>
  );
}
