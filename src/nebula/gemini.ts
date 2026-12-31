// Gemini runs through Antigravity's interactive CLI. Keep "custom" on the
// wire: the daemon looks up the program and prompt flag on the target computer.
import { KIND_LABEL } from "./harnesses.ts";
import type { Picked } from "./startModel";
import type { AgentKind, AgentPreset } from "./types";

type Settings = Record<string, unknown>;
type Model = { id: string; label: string };

export const isGeminiAgent = (a?: { kind?: string; custom_harness?: string | null } | null): boolean =>
  a?.kind === "custom" && a.custom_harness === "gemini";

/** The transcript/turn kind string passed to Rust commands ("gemini" for Antigravity). */
export const transcriptKind = (a?: { kind: AgentKind; custom_harness?: string | null } | null): string | undefined =>
  a ? (isGeminiAgent(a) ? "gemini" : a.kind) : undefined;

const isGemini = (p?: AgentPreset) => isGeminiAgent(p);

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

/** When More options opens New task, keep the target and the model shown on Home. */
export type GeminiStart = { machine: string | null; model?: string | null };

/** Task menus offer built-ins and the target's Gemini harness.
 *  Never reinterpret a Gemini selection as a built-in while switching machines. */
export function taskAgent(
  target: Settings | null, enabled: AgentKind[], usual: { kind: AgentKind; picked: Picked },
  hand?: AgentKind, model?: string | null,
) {
  const task = geminiTask(target, []);
  const kinds: AgentKind[] = task.agent ? [...enabled, "custom"] : enabled;
  const selected = hand === "custom";
  const preset = selected ? task.agent ?? undefined : undefined;
  const chosen = task.models.find((m) => m.id === model);
  const pick = selected ? { model: chosen?.id ?? preset?.model } : usual.picked;
  const launch: Picked = preset ? { ...pick, custom_harness: "gemini" } : pick;
  return {
    task, kinds, preset, blocked: selected && !preset,
    kind: selected ? "custom" as const : usual.kind,
    model: pick, launch,
  };
}

// Only menus that offer a specific Gemini entry can label it this way.
export const taskLabel = (kind: AgentKind) => kind === "custom" ? "Gemini" : KIND_LABEL[kind];

// Recheck the target when a queued task starts. A generic custom agent
// must never silently become Gemini, or fall back to a different CLI.
export function taskPreset(settings: Settings, kind: AgentKind, launch?: Picked) {
  if (kind !== "custom" || launch?.custom_harness !== "gemini") return;
  const { agent } = geminiTask(settings, []);
  if (!agent) throw new Error("Gemini is unavailable on this machine.");
  return agent;
}
