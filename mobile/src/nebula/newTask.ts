// Starting a task from the phone: the same CreateAgent request the desktop's
// New task makes (actions.ts createAgent), in a checkout of the project,
// with the harness, model and effort Settings › Agents has. Pure parts here,
// so the tests check the request it builds.
import type { AgentKind, Worktree } from "@shared/nebula/types";
import { createAgentFields } from "@shared/nebula/launch";

type Settings = Record<string, unknown>;

export const HARNESSES: AgentKind[] = ["claude", "codex", "cursor", "pi", "muse", "open_code"];
/** Settings store the TUI's names (`opencode`), not the protocol's. */
const stem = (k: AgentKind) => (k === "open_code" ? "opencode" : k);

/** The harness quick tasks start with (the desktop's defaultKind). */
export function defaultKind(settings: Settings): AgentKind {
  return HARNESSES.find((h) => stem(h) === settings.quick_prompt_kind) ?? "claude";
}

/** `agent-1`, `agent-2`…: the first name no thread in the checkout has. */
export function agentName(taken: string[]): string {
  for (let n = 1; ; n++) if (!taken.includes(`agent-${n}`)) return `agent-${n}`;
}

function setting(settings: Settings, kind: AgentKind, which: "model" | "effort"): string | null {
  const v = settings[`${stem(kind)}_${which}`];
  return typeof v === "string" && v && v !== "default" ? v : null;
}

/** The checkouts to offer, the main one first. */
export const checkouts = (worktrees: Worktree[], project: string) =>
  worktrees.filter((w) => w.project_id === project).sort((a, b) => Number(b.is_main) - Number(a.is_main) || a.sort_order - b.sort_order);

/** The body of the CreateAgent request. */
export function createAgentBody(o: { worktree: string; kind: AgentKind; settings: Settings; prompt: string; taken: string[] }) {
  const fields = createAgentFields(o.kind, { model: setting(o.settings, o.kind, "model"), effort: setting(o.settings, o.kind, "effort") });
  return {
    worktree: o.worktree,
    name: agentName(o.taken),
    kind: o.kind,
    custom_harness: null,
    model: fields.model,
    effort: fields.effort,
    auto_title: true,
    cloud_prompt: null,
    starting_prompt: o.prompt.trim() || null,
    issue_url: null,
  };
}
