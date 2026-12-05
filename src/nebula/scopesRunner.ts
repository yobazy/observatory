// Hands every live agent's limits to the Rust side (scope_guard.rs) whenever
// the agents, worktrees or cards change: it rewrites scopes.json and makes
// sure each worktree's settings have the guard's hook.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { useCards } from "./cards";
import { scopeSync } from "./scopes";
import { flash, useAppState } from "./store";

let last = "";

/** Mount once. */
export function useScopesSync() {
  const cards = useCards();
  const { agents, worktrees, projects, prefs, link, loaded } = useAppState();
  const top = prefs?.topLead;
  const notesFolder = prefs?.notesFolder;
  // Until the daemon's lists are in, every agent would drop out of the file.
  const ready = loaded && link.state === "connected";
  useEffect(() => {
    if (isPreview() || !ready) return;
    const sync = scopeSync({ agents, worktrees, projects, cards, top, notesFolder });
    const text = JSON.stringify(sync);
    if (text === last) return;
    last = text;
    invoke("scopes_sync", { ...sync }).catch((e) => {
      last = "";
      flash(`Couldn't keep threads to their projects: ${e instanceof Error ? e.message : String(e)}`, 6000);
    });
  }, [agents, worktrees, projects, cards, top, notesFolder, ready]);
}
