// Keep awake: the status bar's coffee cup asks the app (awake.rs) to hold
// `caffeinate -i` while it's on, or in Auto while any thread works.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { getState, subscribe, threadAgents } from "./store";
import { threadCounts, wantAwake } from "./statusBar";

let held = false;
const listeners = new Set<() => void>();

/** Whether caffeinate is holding the Mac awake right now. */
export function useAwakeHeld(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => held,
  );
}

function setHeld(next: boolean) {
  if (next === held) return;
  held = next;
  listeners.forEach((l) => l());
}

/** Follows the pref and the working count for the app's lifetime. */
export function useKeepAwake() {
  useEffect(() => {
    let asked: boolean | null = null;
    const sync = () => {
      const s = getState();
      const want = wantAwake(s.prefs.keepAwake, threadCounts(threadAgents(s)).working);
      if (want === asked) return;
      asked = want;
      if (isPreview()) return setHeld(want);
      invoke<boolean>("keep_awake", { on: want }).then(setHeld, () => setHeld(false));
    };
    sync();
    const off = subscribe(sync);
    return () => {
      off();
      if (asked && !isPreview()) void invoke("keep_awake", { on: false }).catch(() => {});
    };
  }, []);
}
