// The agent harnesses and what Settings › Agents says about them: which are
// on, which new tasks start with, the model and effort set for each. Pure
// (no app imports), so the phone's New task shares it as
// `@shared/nebula/harnesses`.
import type { AgentKind } from "./types";

type Settings = Record<string, unknown>;

export const HARNESSES: AgentKind[] = ["claude", "codex", "cursor", "pi", "muse", "open_code"];

export const KIND_LABEL: Record<AgentKind, string> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  pi: "Pi",
  muse: "Muse",
  grok: "Grok",
  open_code: "OpenCode",
  custom: "Custom",
};

/** The settings-key stem nebula uses for a harness (`claude_model`, …). */
export function settingsStem(kind: AgentKind): string {
  return kind === "open_code" ? "opencode" : kind;
}

/** The model or effort Settings has for `kind`; null for the CLI's own. */
export function launchSetting(settings: Settings, kind: AgentKind, which: "model" | "effort"): string | null {
  const v = settings[`${settingsStem(kind)}_${which}`];
  return typeof v === "string" && v && v !== "default" ? v : null;
}

/** The harness the user starts quick tasks with in the TUI. Settings store
 *  the TUI's own names (`opencode`), not the protocol's (`open_code`). */
export function defaultKind(settings: Settings): AgentKind {
  const k = settings.quick_prompt_kind;
  const kind = HARNESSES.find((h) => settingsStem(h) === k);
  return kind ?? "claude";
}

/** The harnesses Settings › Agents has on, which New task offers: Claude
 *  Code unless turned off, the rest once turned on. */
export function enabledKinds(settings: Settings): AgentKind[] {
  return HARNESSES.filter((k) => (k === "claude" ? settings.claude_enabled !== false : settings[`${settingsStem(k)}_enabled`] === true));
}

/** The settings a task on another machine starts with: this machine's
 *  (`here`), and for an agent that's on only there, that machine's own switch,
 *  model and effort. */
export function settingsThere(here: Settings, there: Settings | null): Settings {
  if (!there) return here;
  const mine = enabledKinds(here);
  const out = { ...here };
  for (const k of enabledKinds(there)) {
    if (mine.includes(k)) continue;
    for (const which of ["enabled", "model", "effort"]) out[`${settingsStem(k)}_${which}`] = there[`${settingsStem(k)}_${which}`];
  }
  return out;
}
