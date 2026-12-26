// Which models the model menu offers (stripMenus.ts): the versions each CLI
// says it has on the machine (claude_models.rs, codex_models.rs), the older
// ones kept apart for "More models". Until a CLI has answered, or when it
// can't, Claude's four families stand in. models.ts does the asking.
// Kept free of the app so its tests run under plain Node.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/agent-session/options/model-catalog/legacy-agent-models.ts
import { modelName } from "./composerStrip.ts";
import type { CodexModel } from "./cornerPet.ts";
import { LAUNCH } from "./launch.ts";
import type { AgentKind } from "./types";

export interface ModelOption {
  /** What the CLI takes for it: "opus", "claude-opus-5-5", "gpt-6.3-astra". */
  id: string;
  /** The version an alias runs: "claude-opus-5-6" for "opus". */
  resolved?: string | null;
  name: string;
  line: string;
  /** The effort levels it takes, lowest first; none when it has no effort. */
  efforts: string[];
  /** The level it runs at when nothing asks for another, if the CLI says. */
  defaultEffort?: string | null;
  /** Kept behind "More models". */
  older: boolean;
}

/** claude_models.rs's rows. */
export type ClaudeModel = Omit<ModelOption, "resolved"> & { resolved: string | null };

/** Claude Code's `--model` and `/model` aliases, each its family's latest. */
export const CLAUDE_MODELS = [
  { id: "opus", label: "Opus", line: "Complex and everyday work" },
  { id: "fable", label: "Fable", line: "Hardest problems, costs the most" },
  { id: "sonnet", label: "Sonnet", line: "Quicker and cheaper" },
  { id: "haiku", label: "Haiku", line: "Fastest, for quick answers" },
] as const;

const CLAUDE_FALLBACK: ModelOption[] = CLAUDE_MODELS.map((m) => ({ id: m.id, name: m.label, line: m.line, efforts: LAUNCH.claude.efforts, older: false }));

/** What a kind's menu offers before its CLI has answered. */
export function fallbackModels(kind: AgentKind): ModelOption[] {
  return kind === "claude" ? CLAUDE_FALLBACK : [];
}

const LONG = /\[1m\]$/i;

/** A row's name with its version: the CLI calls an alias "Opus 5.6" on some
 *  accounts and only "Opus" on others, but always says what it runs. */
function versioned(m: ClaudeModel): string {
  if (!m.resolved || !/^[a-z]+(\[1m\])?$/i.test(m.id)) return m.name;
  return modelName(LONG.test(m.id) && !LONG.test(m.resolved) ? `${m.resolved}[1m]` : m.resolved);
}

/** Claude Code's list, its latest models in the words the menu has for their
 *  families. An older one's name says enough. */
export function claudeOptions(rows: readonly ClaudeModel[]): ModelOption[] {
  return rows.map((m) => ({ ...m, name: versioned(m), line: m.older ? "" : (CLAUDE_MODELS.find((f) => f.id === m.id)?.line ?? m.line) }));
}

const VERSIONED = /^([a-z]+)-(\d+(?:\.\d+)*)-([a-z][a-z0-9-]*)$/;

function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** Codex's list: a model is older once its family has a newer one listed
 *  ("gpt-6.1-sol" beside "gpt-6.2-sol"). */
export function codexOptions(rows: readonly CodexModel[]): ModelOption[] {
  const parts = rows.map((m) => VERSIONED.exec(m.slug));
  return rows.map((m, i) => {
    const own = parts[i];
    const older = !!own && parts.some((o) => !!o && o[1] === own[1] && o[3] === own[3] && newer(o[2], own[2]));
    return { id: m.slug, name: m.name || m.slug, line: older ? "" : (m.line ?? "").replace(/\.$/, ""), efforts: m.efforts, ...(m.defaultEffort ? { defaultEffort: m.defaultEffort } : {}), older };
  });
}

/** An id without its 1M window or release date, which a log and a list can
 *  differ on. */
const bare = (id: string) => id.trim().toLowerCase().replace(/\[1m\]$/, "").replace(/-\d{8}$/, "");

/** The model a thread is on: `ran`, the version its log says, else `asked`,
 *  what it was started with. A list that names no versions goes by family. */
export function currentModel(models: readonly ModelOption[], ran: string | null | undefined, asked: string | null | undefined): ModelOption | null {
  const id = ran ?? asked;
  if (!id) return null;
  const want = bare(id);
  const same = models.find((m) => bare(m.id) === want || (!!m.resolved && bare(m.resolved) === want));
  if (same) return same;
  if (models.some((m) => m.resolved)) return null;
  const family = /opus|sonnet|haiku|fable/.exec(want)?.[0];
  return models.find((m) => m.id === family) ?? null;
}

/** The effort said for a thread: "default", as Codex's log has it when nothing
 *  asked for another, is the level its model runs at by itself. */
export function effortOn(models: readonly ModelOption[], now: { model: string | null; effort: string | null; ran: string | null }): string | null {
  return now.effort === "default" ? (currentModel(models, now.ran, now.model)?.defaultEffort ?? null) : now.effort;
}

/** An alias as the version it runs, so it can be said in full: "opus" →
 *  "claude-opus-5-6". Anything else as it is. */
export function versionOf(models: readonly ModelOption[], id: string): string {
  return models.find((m) => m.id === id)?.resolved ?? id;
}

/** Weakest first, for finding the nearest level a model does take. */
const ORDER = ["off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"];

/** `effort`, or the strongest level under it that `efforts` has, for a model
 *  that doesn't take it. */
export function fitEffort(efforts: readonly string[], effort: string | null): string | null {
  if (!effort || !efforts.length || efforts.includes(effort)) return effort;
  const at = ORDER.indexOf(effort);
  return [...efforts].reverse().find((e) => ORDER.indexOf(e) <= at) ?? efforts[0];
}

/** Whether a model answers a search: every word typed is in its name or id,
 *  so "opus 5" and "5.5" both find Opus 5.5. */
export function matchesModel(m: { id: string; label: string }, query: string): boolean {
  const hay = `${m.label} ${m.id}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
