// Hands Run free's and Reviewer approves' projects to the Rust side (permissions.rs) whenever the
// cards, the default in Settings or the project list change, which also puts their hooks in your Claude
// settings or takes it out.
import { useEffect, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { useCards } from "./cards";
import { permissionSync } from "./permissions";
import { flash, useAppState } from "./store";

let last = "";

/** Mount once. */
export function usePermissionsSync() {
  const cards = useCards();
  const { projects: all, machineOf, prefs, link } = useAppState();
  // This machine's own: another machine's serve applies its projects' levels.
  const projects = useMemo(() => Object.fromEntries(Object.entries(all).filter(([id]) => !machineOf[id])), [all, machineOf]);
  const top = prefs?.topLead;
  // The app's default, for every project without a level of its own.
  const global = prefs?.permissionsDefault;
  // Until the daemon's projects are in, a Run free card has no folder yet,
  // and syncing then would take the hook out for a moment.
  const ready = link.state === "connected" && Object.keys(projects).length > 0;
  useEffect(() => {
    if (isPreview() || !ready) return;
    const sync = permissionSync(cards, projects, top, global);
    const text = JSON.stringify(sync);
    if (text === last) return;
    last = text;
    invoke("permissions_sync", { ...sync }).catch((e) => {
      last = "";
      flash(`Couldn't set up permissions: ${e instanceof Error ? e.message : String(e)}`);
    });
  }, [cards, projects, top, global, ready]);
}
