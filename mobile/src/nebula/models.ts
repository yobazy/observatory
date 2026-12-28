// Which agents a machine offers, and which models each of them has there, for
// picking what a task starts on (Home and New task). Settings › Agents says
// the first; the CLIs say the second (`claude_models`, `codex_models`), as on
// the desktop (modelCatalog.ts), which has stand-ins until they've answered.
// Asked for once a machine is reached, and again when that's ten minutes old.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { CodexModel } from "@shared/nebula/cornerPet";
import { claudeOptions, codexOptions, fallbackModels, type ClaudeModel, type ModelOption } from "@shared/nebula/modelCatalog";
import type { AgentKind } from "@shared/nebula/types";
import { conn } from "./client";
import { kindsOffered } from "./newTask";

type Settings = Record<string, unknown>;

const FRESH_MS = 10 * 60_000;
/** Settings are read again sooner: what they say is what you'd be told it starts on. */
const SETTINGS_MS = 20_000;
const known = new Map<string, unknown>();
const askedAt = new Map<string, number>();
const subs = new Set<() => void>();
let version = 0;

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

function ask<T>(hostId: string, cmd: string, keep: (v: T) => boolean, fresh = FRESH_MS) {
  const key = `${hostId}/${cmd}`;
  if (Date.now() - (askedAt.get(key) ?? 0) < fresh) return;
  askedAt.set(key, Date.now());
  conn(hostId)
    .invoke<T>(cmd)
    .then(
      (v) => {
        if (!keep(v)) return;
        known.set(key, v);
        version++;
        subs.forEach((f) => f());
      },
      // An older server, or the connection went: asked again next time.
      () => askedAt.delete(key),
    );
}

/** While it's on screen, Settings may change on the Mac. */
const LOOK_MS = 30_000;

const some = (v: unknown) => Array.isArray(v) && v.length > 0;

export interface Agents {
  /** Settings › Agents there; null until read. */
  settings: Settings | null;
  /** The agents it has on, its default first; null until read. */
  kinds: AgentKind[] | null;
  models(kind: AgentKind): ModelOption[];
  /** Codex's own rows, for reading a model's name in words. */
  codex: CodexModel[];
}

/** What `hostId` offers, asked for while `on`: it's reached, and you're there to see it. */
export function useAgents(hostId: string | undefined, on: boolean): Agents {
  const v = useSyncExternalStore(subscribe, () => version, () => version);
  const settings = (hostId ? (known.get(`${hostId}/read_settings`) as Settings | undefined) : undefined) ?? null;
  const kinds = useMemo(() => settings && kindsOffered(settings), [settings]);
  const claude = !!kinds?.includes("claude");
  const codex = !!kinds?.includes("codex");
  useEffect(() => {
    if (!hostId || !on) return;
    const look = () => ask<Settings | null>(hostId, "read_settings", (s) => !!s, SETTINGS_MS);
    look();
    if (claude) ask(hostId, "claude_models", some);
    if (codex) ask(hostId, "codex_models", some);
    const t = setInterval(look, LOOK_MS);
    return () => clearInterval(t);
  }, [hostId, on, claude, codex]);
  return useMemo(() => {
    const rows = <T,>(cmd: string) => (known.get(`${hostId}/${cmd}`) as T[] | undefined) ?? [];
    const by = { claude: claudeOptions(rows<ClaudeModel>("claude_models")), codex: codexOptions(rows<CodexModel>("codex_models")) };
    return {
      settings,
      kinds,
      codex: rows<CodexModel>("codex_models"),
      models: (kind) => {
        const got = kind === "claude" || kind === "codex" ? by[kind] : [];
        return got.length ? got : fallbackModels(kind);
      },
    };
  }, [hostId, settings, kinds, v]);
}
