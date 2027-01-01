import { Text } from "react-native";
import { stripParts } from "@shared/nebula/composerStrip";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import type { Agent } from "@shared/nebula/types";
import { useThreadHealth } from "@/nebula/health";
import { C, T } from "@/theme";

export function useAgentModel(hostId: string | undefined, agent: Agent) {
  const ran = useThreadHealth(hostId ?? "", agent.id)?.context?.model;
  const { model } = stripParts({ model: agent.model, effort: agent.effort, ran, level: null, gauge: null });
  return `${KIND_LABEL[agent.kind]} · ${model}`;
}

export function AgentModel({ words }: { words: string }) {
  return <Text style={{ color: C.muted, fontSize: T.caption, fontWeight: "500" }}>{words}</Text>;
}
