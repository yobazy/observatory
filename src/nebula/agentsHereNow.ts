// The agents installed on this machine (agentsHere.ts), asked once and kept
// while the one that's needed is among them. One that's missing is looked for
// again each time the window comes forward: it's being installed in Terminal.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB, isPreview } from "./client";
import { missingAgent, type AgentsInstalled } from "./agentsHere";
import type { AgentKind } from "./types";

let here: AgentsInstalled | null = null;
let asking: Promise<AgentsInstalled | null> | null = null;
const listeners = new Set<() => void>();

/** `?agents=none|codex|path` in the browser preview: a Mac to look at. */
const MOCK: Record<string, AgentsInstalled> = {
  none: { found: [], offPath: [], profile: "~/.zprofile" },
  codex: { found: ["codex"], offPath: [], profile: null },
  path: { found: [], offPath: ["claude"], profile: "~/.zprofile" },
};

async function ask(): Promise<AgentsInstalled | null> {
  if (isPreview()) return MOCK[new URLSearchParams(location.search).get("agents") ?? ""] ?? null;
  // The web app's machine is a server's, with no window to install from.
  return IS_WEB ? null : invoke<AgentsInstalled | null>("agents_installed").catch(() => null);
}

/** Look again; one look at a time. An answer that never came leaves the last. */
export function lookForAgents(): Promise<AgentsInstalled | null> {
  asking ??= ask().then((got) => {
    asking = null;
    if (got) {
      here = got;
      listeners.forEach((l) => l());
    }
    return here;
  });
  return asking;
}

/** What's installed here, looked for again while `kind` isn't. */
export function useAgentsHere(kind: AgentKind): AgentsInstalled | null {
  const now = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => here,
  );
  const unsure = !now || !!missingAgent(now, kind);
  useEffect(() => {
    if (!unsure) return;
    void lookForAgents();
    const again = () => void lookForAgents();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [unsure, kind]);
  return now;
}
