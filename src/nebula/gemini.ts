// Gemini runs through Antigravity's interactive CLI. Keep "custom" on the
// wire: the daemon looks up the program and prompt flag on the target Mac.
import type { AgentPreset } from "./types";

type Settings = Record<string, unknown>;
type Model = { id: string; label: string };

const isGemini = (p?: AgentPreset) => p?.kind === "custom" && p.custom_harness === "gemini";

const object = (v: unknown): Settings =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Settings : {};

/** The target's model list comes from agy models. Older desktops can
 *  launch the same agent through a plain preset named Gemini. */
export function geminiTask(settings: Settings | null, presets: AgentPreset[]) {
  const row = object(object(settings?.harnesses).gemini);
  const saved = presets.find((p) => p.name === "Gemini");
  const available = typeof row.program === "string" && !!row.program.trim() && row.enabled !== false &&
    (row.prompt_flag === "-i" || row.prompt_flag === "--prompt-interactive");
  const plain = isGemini(saved) && !saved?.prefix && !saved?.postfix && !saved?.skip_task && !saved?.effort;
  const others = plain ? presets.filter((p) => p !== saved) : presets;
  if (!available || (saved && !plain)) return { presets: others, agent: null, models: [] };

  const models: Model[] = [];
  if (row.model_flag === "--model" && Array.isArray(row.models)) {
    for (const item of row.models) {
      const { id, hint } = object(item);
      if (typeof id !== "string" || !id.trim() || models.some((m) => m.id === id)) continue;
      models.push({ id, label: typeof hint === "string" && hint.trim() ? hint.trim().replace(/^Gemini +/, "") : id });
    }
  }
  const fallback = row.model_flag === "--model" && typeof row.model_default === "string" ? row.model_default.trim() : "";
  const base = saved?.model || fallback || null;
  const agent: AgentPreset = { name: "Gemini", kind: "custom", custom_harness: "gemini", model: base === "default" ? null : base };
  return { presets: [agent, ...others], agent, models };
}

export type GeminiTask = ReturnType<typeof geminiTask>;
