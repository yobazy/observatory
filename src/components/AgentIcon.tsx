import type { Agent, AgentKind } from "../nebula/types";
import { KIND_LABEL } from "../nebula/harnesses";
import openai from "../vendor/agent-icons/openai.svg";
import claude from "../vendor/agent-icons/claude.svg";
import cursor from "../vendor/agent-icons/cursor.svg";
import pi from "../vendor/agent-icons/pi.svg";
import muse from "../vendor/agent-icons/muse.svg";
import grok from "../vendor/agent-icons/grok.svg";
import opencode from "../vendor/agent-icons/opencode.svg";

const marks: Record<AgentKind, string | null> = {
  codex: openai, claude, cursor, pi, muse, grok, open_code: opencode, custom: null,
};

/** A stable harness mark. AgentDot supplies the current status separately. */
export function AgentIcon({ agent, size }: { agent: Pick<Agent, "kind" | "custom_harness">; size: number }) {
  if (agent.custom_harness === "gemini")
    return <GeminiMark size={size} className="agent-icon" />;
  const mark = marks[agent.kind];
  const label = agent.kind === "custom" ? agent.custom_harness || "Custom" : KIND_LABEL[agent.kind];
  const mask = mark ? `url("${mark}") center / contain no-repeat` : undefined;
  return (
    <span className={`agent-icon agent-icon-${agent.kind}`} style={{ width: size, height: size }} role="img" aria-label={label}>
      {mark ? <span style={{ mask, WebkitMask: mask }} /> : (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
          <rect x="1" y="2" width="18" height="16" rx="4" />
          <path d="m5 6 4 4-4 4m5 0h5" />
        </svg>
      )}
    </span>
  );
}

export function GeminiMark({ size, className }: { size: number; className: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className={className} role="img" aria-label="Gemini">
      <path d="M8 1C9 5.5 10.5 7 15 8 10.5 9 9 10.5 8 15 7 10.5 5.5 9 1 8 5.5 7 7 5.5 8 1Z" fill="currentColor" stroke="currentColor" />
    </svg>
  );
}
