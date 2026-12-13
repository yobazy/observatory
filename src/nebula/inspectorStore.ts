// This window's inspector (Inspector.tsx): open or not, its width and tab,
// saved per window (inspector.ts) so each window comes back as it was left.
import { useSyncExternalStore } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { readInspector, writeInspector, type InspectorPrefs, type InspectorTab } from "./inspector";

function windowLabel(): string {
  try {
    return getCurrentWindow().label || "main";
  } catch {
    // The browser preview has no window of its own.
    return "main";
  }
}

function storage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

const label = windowLabel();
let prefs = readInspector(storage(), label);
const listeners = new Set<() => void>();

export const getInspector = () => prefs;

export function setInspector(patch: Partial<InspectorPrefs>) {
  prefs = { ...prefs, ...patch };
  writeInspector(storage(), label, prefs);
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

export const useInspector = () => useSyncExternalStore(subscribe, getInspector);

/** ⌥⌘I and the band's toggle. */
export const toggleInspector = () => setInspector({ open: !prefs.open });

export const showInspectorTab = (tab: InspectorTab) => setInspector({ open: true, tab });

/** A view's own way in (⇧⌘E for Files): open on that tab, or close the
 *  panel when it's already showing it. */
export function toggleInspectorTab(tab: InspectorTab) {
  if (prefs.open && prefs.tab === tab) setInspector({ open: false });
  else setInspector({ open: true, tab });
}
