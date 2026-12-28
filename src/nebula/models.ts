// Asks each machine's CLIs which models they have, for the model menus
// (modelCatalog.ts), and keeps the answers. Asked as a menu's button shows,
// so the list is there when it opens, and again once it's ten minutes old:
// a CLI may have been updated since.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";
import { isPreview } from "./client";
import type { CodexModel } from "./cornerPet";
import { invokeOn } from "./hubs";
import { claudeOptions, codexOptions, fallbackModels, type ClaudeModel, type ModelOption } from "./modelCatalog";
import type { AgentKind } from "./types";

const FRESH_MS = 10 * 60_000;

let known: Record<string, ModelOption[]> = {};
const readAt = new Map<string, number>();
const askedAt = new Map<string, number>();
const listeners = new Set<() => void>();

const keyOf = (kind: AgentKind, machine: string | null) => `${kind}@${machine ?? ""}`;

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

async function read(kind: AgentKind, machine: string | null): Promise<ModelOption[]> {
  if (isPreview()) return (await import("./mockModels")).mockModels(kind);
  const cmd = kind === "claude" ? "claude_models" : "codex_models";
  // A machine on an older Observatory can't say: this one's list stands in.
  const rows = await (machine ? invokeOn<unknown[]>(machine, cmd).catch(() => invoke<unknown[]>(cmd)) : invoke<unknown[]>(cmd));
  return kind === "claude" ? claudeOptions(rows as ClaudeModel[]) : codexOptions(rows as CodexModel[]);
}

export function askModels(kind: AgentKind, machine: string | null) {
  if (kind !== "claude" && kind !== "codex") return;
  const key = keyOf(kind, machine);
  if (Date.now() - (askedAt.get(key) ?? 0) < FRESH_MS) return;
  askedAt.set(key, Date.now());
  void read(kind, machine)
    .then((models) => {
      if (!models.length) return;
      readAt.set(key, Date.now());
      known = { ...known, [key]: models };
      listeners.forEach((l) => l());
    })
    .catch(() => {});
}

/** The models `kind` has on `machine` (null for here), as last heard. */
export function modelsNow(kind: AgentKind, machine: string | null): ModelOption[] {
  return known[keyOf(kind, machine)] ?? fallbackModels(kind);
}

/** The same, asked for when they aren't fresh; `open` asks again as a menu opens. */
export function useModels(kind: AgentKind, machine: string | null, open: boolean): ModelOption[] {
  useSyncExternalStore(subscribe, () => known);
  useEffect(() => askModels(kind, machine), [kind, machine, open]);
  return modelsNow(kind, machine);
}

/** Routing uses only a recent, successful local CLI reading. */
export function localModels(kind: AgentKind) {
  const key = keyOf(kind, null);
  return Date.now() - (readAt.get(key) ?? 0) < FRESH_MS ? known[key] ?? [] : [];
}
