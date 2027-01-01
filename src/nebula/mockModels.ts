// The browser preview's models: a CLI's list as claude_models.rs and
// codex_models.rs give it.
import { claudeOptions, codexOptions, type ModelOption } from "./modelCatalog";
import type { AgentKind } from "./types";

const CLAUDE = ["low", "medium", "high", "xhigh", "max"];
const CODEX = ["low", "medium", "high", "xhigh", "max", "ultra"];

const latest = (id: string, version: string) => ({ id, resolved: `claude-${id}-${version.replace(".", "-")}`, name: `${id[0].toUpperCase()}${id.slice(1)} ${version}`, line: "", efforts: CLAUDE, older: false });
const older = (id: string, name: string, efforts = CLAUDE) => ({ id, resolved: id, name, line: "", efforts, older: true });

export function mockModels(kind: AgentKind): ModelOption[] {
  if (kind === "claude")
    return claudeOptions([
      latest("opus", "5.6"),
      latest("fable", "5.2"),
      latest("sonnet", "5.6"),
      latest("haiku", "5.5"),
      older("claude-opus-5-5", "Opus 5.5"),
      older("claude-sonnet-5-5", "Sonnet 5.5"),
      older("claude-fable-5-1", "Fable 5.1"),
      older("claude-haiku-4-5-20251001", "Haiku 4.5", []),
      older("claude-opus-5", "Opus 5"),
      older("claude-opus-4-6", "Opus 4.6", ["low", "medium", "high", "max"]),
    ]);
  return codexOptions([
    { slug: "gpt-6.3-astra", name: "GPT-6.3-Astra", line: "Our most capable and intuitive model.", efforts: [...CODEX, "persistent"], defaultEffort: "low" },
    { slug: "gpt-6.2-astra", name: "GPT-6.2-Astra", efforts: CODEX },
    { slug: "gpt-6.2-sol", name: "GPT-6.2-Sol", line: "Fast, go-to model for coding and everyday work.", efforts: CODEX, defaultEffort: "low" },
    { slug: "gpt-6.1-sol", name: "GPT-6.1-Sol", efforts: CODEX },
    { slug: "gpt-6-luna", name: "GPT-6-Luna", line: "Fast and affordable model for easier tasks.", efforts: CODEX.slice(0, 5), defaultEffort: "medium" },
  ]);
}

export function mockSettings() {
  return {
    codex_enabled: true, cursor_enabled: true, claude_model: "claude-opus-5-5", claude_effort: "high",
    harnesses: { gemini: {
      program: "agy", prompt_flag: "-i", model_flag: "--model", model_default: "gemini-4-neon-medium",
      models: [{ id: "gemini-4-neon-medium", hint: "Neon (Medium)" }, { id: "gemini-4-carbon-high", hint: "Carbon (High)" }],
    } },
  };
}
