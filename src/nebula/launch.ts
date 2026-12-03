// One table that knows how each agent CLI is launched: its binary, the flags
// for model, effort and native plan mode, how a first prompt reaches it, the
// flags that loosen or tighten its permissions, and how to pre-accept its
// "trust this folder?" prompt. Per-task model, effort and plan mode become a
// data change here rather than a code change at each launch site.
//
// nebula starts the CLI itself (CreateAgent), and today its request carries
// only `model`, `effort` and `starting_prompt`: there's no field for extra
// launch arguments. So `nebula` on each row says what reaches the CLI through
// nebula now; the rest is kept as data for when nebula gets an args field
// (see NEEDS_ARGS). Kept free of the app so its tests run under plain Node.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/agent-launch/catalog/tui-agent-config.ts
import type { AgentKind } from "./types";

/** How a starting prompt reaches the CLI. `argv`: the last positional
 *  argument. `flag`: the value of `promptFlag`. `stdin`: piped in. `typed`:
 *  typed into the TUI once it's up (as nebula's follow-ups are). */
export type PromptMode = "argv" | "flag" | "stdin" | "typed";

/** How the CLI's folder-trust prompt is pre-accepted, when it's known and
 *  safe: `claude-json` writes `projects[<path>].hasTrustDialogAccepted` in
 *  Claude Code's `~/.claude.json`; `codex-toml` adds a
 *  `[projects."<path>"] trust_level = "trusted"` table to `~/.codex/config.toml`;
 *  `cursor-file` creates `~/.cursor/projects/<slug>/.workspace-trusted`. */
export type TrustStep = "claude-json" | "codex-toml" | "cursor-file";

export interface LaunchSpec {
  kind: AgentKind;
  /** The command nebula runs, or null when the user names it (custom). */
  bin: string | null;
  /** `--model <name>`, or null when the CLI has none. */
  modelFlag: string | null;
  /** The effort flag: `{flag}` takes the level as its value; `{config}`
   *  sets it as `-c <key>=<level>`. Null when the CLI has none. */
  effort: { flag: string } | { config: string } | null;
  /** The levels the CLI accepts, lowest first. */
  efforts: string[];
  /** Arguments that start the CLI in its own plan (read-only) mode, or null
   *  when it has none and the plan-and-stop postfix stands in. */
  planArgs: string[] | null;
  prompt: { mode: PromptMode; flag?: string };
  /** Whether a positional prompt goes after `--`, so one starting with `-`
   *  isn't read as a flag. */
  separator: boolean;
  /** A flag that fills the input box without sending, or null. */
  prefillFlag: string | null;
  /** Permission presets: `auto` runs without asking, `readOnly` can't edit. */
  permissions: { auto: string[]; readOnly: string[] };
  /** Pre-accepting the folder-trust prompt, or null when it isn't known or
   *  isn't safe to do from outside the CLI. */
  preflightTrust: TrustStep | null;
  /** What nebula's CreateAgent passes to the CLI today. */
  nebula: { model: boolean; effort: boolean };
}

/** Said wherever a row's setting can't reach the CLI yet. */
export const NEEDS_ARGS = "needs nebula args field";

const none = { auto: [], readOnly: [] };

export const LAUNCH: Record<AgentKind, LaunchSpec> = {
  claude: {
    kind: "claude",
    bin: "claude",
    modelFlag: "--model",
    effort: { flag: "--effort" },
    efforts: ["low", "medium", "high", "xhigh", "max"],
    planArgs: ["--permission-mode", "plan"],
    prompt: { mode: "argv" },
    separator: true,
    prefillFlag: "--prefill",
    permissions: {
      auto: ["--dangerously-skip-permissions"],
      readOnly: ["--permission-mode", "plan"],
    },
    preflightTrust: "claude-json",
    nebula: { model: true, effort: true },
  },
  codex: {
    kind: "codex",
    bin: "codex",
    modelFlag: "--model",
    effort: { config: "model_reasoning_effort" },
    efforts: ["minimal", "low", "medium", "high", "xhigh"],
    planArgs: null,
    prompt: { mode: "argv" },
    separator: false,
    prefillFlag: null,
    permissions: {
      auto: ["--dangerously-bypass-approvals-and-sandbox"],
      readOnly: ["--sandbox", "read-only", "--ask-for-approval", "on-request"],
    },
    preflightTrust: "codex-toml",
    nebula: { model: true, effort: true },
  },
  cursor: {
    kind: "cursor",
    bin: "cursor-agent",
    modelFlag: "--model",
    effort: null,
    efforts: [],
    planArgs: null,
    prompt: { mode: "argv" },
    separator: false,
    prefillFlag: null,
    permissions: { auto: ["--yolo"], readOnly: [] },
    preflightTrust: "cursor-file",
    nebula: { model: true, effort: false },
  },
  pi: {
    kind: "pi",
    bin: "pi",
    modelFlag: "--model",
    effort: { flag: "--thinking" },
    efforts: ["off", "minimal", "low", "medium", "high", "xhigh"],
    planArgs: null,
    prompt: { mode: "argv" },
    separator: false,
    prefillFlag: null,
    permissions: none,
    preflightTrust: null,
    nebula: { model: true, effort: true },
  },
  muse: {
    kind: "muse",
    bin: "muse",
    modelFlag: null,
    effort: null,
    efforts: [],
    planArgs: null,
    prompt: { mode: "typed" },
    separator: false,
    prefillFlag: null,
    permissions: none,
    preflightTrust: null,
    nebula: { model: false, effort: false },
  },
  grok: {
    kind: "grok",
    bin: "grok",
    modelFlag: "--model",
    effort: { flag: "--effort" },
    efforts: ["low", "medium", "high"],
    planArgs: null,
    prompt: { mode: "argv" },
    separator: true,
    prefillFlag: null,
    permissions: { auto: ["--permission-mode", "bypassPermissions"], readOnly: [] },
    preflightTrust: null,
    nebula: { model: true, effort: false },
  },
  open_code: {
    kind: "open_code",
    bin: "opencode",
    modelFlag: "--model",
    effort: null,
    efforts: [],
    planArgs: ["--agent", "plan"],
    prompt: { mode: "flag", flag: "--prompt" },
    separator: false,
    prefillFlag: null,
    permissions: none,
    preflightTrust: null,
    nebula: { model: true, effort: false },
  },
  custom: {
    kind: "custom",
    bin: null,
    modelFlag: null,
    effort: null,
    efforts: [],
    planArgs: null,
    prompt: { mode: "typed" },
    separator: false,
    prefillFlag: null,
    permissions: none,
    preflightTrust: null,
    nebula: { model: false, effort: false },
  },
};

export interface LaunchOptions {
  model?: string | null;
  effort?: string | null;
  plan?: boolean;
  permissions?: "auto" | "readOnly" | null;
  prompt?: string | null;
  prefill?: string | null;
}

/** The full command line for `kind` with these options: what the CLI would
 *  get if nebula passed launch arguments through. An effort the CLI doesn't
 *  list is left out rather than passed for it to reject. */
export function buildArgs(kind: AgentKind, o: LaunchOptions = {}): string[] {
  const spec = LAUNCH[kind];
  const args: string[] = spec.bin ? [spec.bin] : [];
  const model = o.model?.trim();
  if (model && spec.modelFlag) args.push(spec.modelFlag, model);
  const effort = o.effort?.trim();
  if (effort && spec.effort && spec.efforts.includes(effort)) {
    if ("flag" in spec.effort) args.push(spec.effort.flag, effort);
    else args.push("-c", `${spec.effort.config}=${effort}`);
  }
  if (o.plan && spec.planArgs) args.push(...spec.planArgs);
  if (o.permissions) {
    for (const a of spec.permissions[o.permissions]) if (!(o.plan && spec.planArgs?.includes(a))) args.push(a);
  }
  const prefill = o.prefill?.trim();
  if (prefill && spec.prefillFlag) args.push(spec.prefillFlag, prefill);
  const prompt = o.prompt?.trim();
  if (prompt) {
    if (spec.prompt.mode === "flag" && spec.prompt.flag) args.push(spec.prompt.flag, prompt);
    else if (spec.prompt.mode === "argv") args.push(...(spec.separator ? ["--", prompt] : [prompt]));
  }
  return args;
}

/** What nebula's CreateAgent gets for these options today: the model and
 *  effort (sent whatever the kind, since nebula ignores what a CLI can't
 *  take, as it always has), and the parts that can't reach the CLI yet,
 *  each named once, so a launch site can say so. */
export function createAgentFields(
  kind: AgentKind,
  o: LaunchOptions,
): { model: string | null; effort: string | null; unsent: string[] } {
  const spec = LAUNCH[kind];
  const unsent: string[] = [];
  const model = o.model?.trim() || null;
  const effort = o.effort?.trim() || null;
  if (model && !spec.nebula.model) unsent.push("model");
  if (effort && !spec.nebula.effort) unsent.push("effort");
  if (o.plan && spec.planArgs) unsent.push("plan mode");
  if (o.permissions) unsent.push("permissions");
  if (o.prefill && spec.prefillFlag) unsent.push("prefill");
  return { model, effort, unsent };
}

/** Whether a task that should stop at a plan needs the plan-and-stop
 *  postfix: always for now, since native plan mode needs nebula to pass
 *  `planArgs`. Once it can, a CLI with planArgs won't. */
export function needsPlanPostfix(kind: AgentKind, nebulaPassesArgs = false): boolean {
  return !(nebulaPassesArgs && LAUNCH[kind].planArgs);
}

// ---- worktrees the app made ----

const CREATED_KEY = "observatory.createdWorktrees";
const MAX_CREATED = 500;

/** Worktree ids Observatory created itself (New task, Dispatch, fan-out, a
 *  lead's START), newest last: the only folders trust is pre-accepted for. */
export function createdWorktrees(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CREATED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function markCreated(worktreeId: string) {
  const next = [...createdWorktrees().filter((id) => id !== worktreeId), worktreeId].slice(-MAX_CREATED);
  try {
    localStorage.setItem(CREATED_KEY, JSON.stringify(next));
  } catch {
    // Forgetting one only means its trust prompt shows as before.
  }
}

/** Whether to pre-accept the trust prompt before `kind` starts in this
 *  worktree: the setting is on, the app made the folder, and the CLI's
 *  mechanism is known. */
export function shouldPreflight(kind: AgentKind, worktreeId: string, on: boolean, created = createdWorktrees()): TrustStep | null {
  if (!on) return null;
  const step = LAUNCH[kind].preflightTrust;
  return step && created.includes(worktreeId) ? step : null;
}
