// The app's life outside its window: the menu bar icon (tray.rs) kept in
// step with what's waiting, closing to the menu bar, and a system-wide
// hotkey that brings up a new task from anywhere, and Quick entry's (S99).
import { oneEach } from "./itemsNow";
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPreview } from "./client";
import { flashSetting, getState, projectOfWorktree, subscribe, threadAgents, waitingAgents } from "./store";
import { QUICK_CAPTURE_CHOICES, QUICK_CAPTURE_DEFAULT } from "./quickCapture";
import { hotkeyLabel, hotkeyPlan, QUICK_ENTRY_DEFAULT, wantedHotkeys, type Binding, type HotkeyAction } from "./quickEntry";

export { QUICK_CAPTURE_CHOICES, QUICK_CAPTURE_DEFAULT };

export function quickCaptureKey(): string {
  return getState().prefs.quickCapture ?? QUICK_CAPTURE_DEFAULT;
}

function trayState() {
  const s = getState();
  const waiting = oneEach(s, waitingAgents(s)).map((a) => ({
    id: a.id,
    label: `${a.name} · ${projectOfWorktree(s, a.worktree_id)?.name ?? ""}`,
  }));
  const working = oneEach(s, threadAgents(s).filter((a) => !a.archived)).filter((a) => a.status === "running").length;
  return { waiting, working };
}

/** Mount once. `onCapture` opens the new-task dialog; `onOpenAgent` shows a
 *  task picked from the menu bar. */
export function useDesktopShell(onCapture: () => void, onOpenAgent: (id: string) => void) {
  // The menu bar icon, rebuilt only when what it shows changes.
  useEffect(() => {
    if (isPreview()) return;
    let last = "";
    const sync = () => {
      const state = trayState();
      const key = JSON.stringify(state);
      if (key === last) return;
      last = key;
      void invoke("update_tray", { state }).catch(() => {});
    };
    sync();
    return subscribe(sync);
  }, []);

  // Picks from the menu bar.
  useEffect(() => {
    if (isPreview()) return;
    const offs = [
      listen<string>("nebula://open-agent", (e) => onOpenAgent(e.payload)),
      listen("nebula://quick-capture", () => onCapture()),
    ];
    return () => offs.forEach((p) => void p.then((off) => off()));
  }, [onCapture, onOpenAgent]);

  // Closing the window hides it: the app keeps running in the menu bar and
  // the dock, and agents keep reporting in. ⌘Q still quits.
  useEffect(() => {
    if (isPreview()) return;
    const win = getCurrentWindow();
    const off = win.onCloseRequested((e) => {
      if (getState().prefs.keepInMenuBar === false) return;
      e.preventDefault();
      void win.hide();
    });
    return () => void off.then((f) => f());
  }, []);

  // The system-wide hotkeys, quick capture and Quick entry (S99),
  // registered at start and again when they're changed in Settings.
  const wanted = useWantedHotkeys();
  captureNow = onCapture;
  // A change moves only the hotkey that changed; all go when the window does.
  useEffect(() => syncHotkeys(), [wanted]);
  useEffect(() => () => void (isPreview() || applyHotkeys([])), []);
}

/** What the main window does on each hotkey: capture brings it up with New
 *  task; Quick entry shows its box over whatever app is in front, or hides it. */
let captureNow: () => void = () => {};
const ACTIONS: Record<HotkeyAction, () => void> = {
  capture: () => void invoke("show_main_window").then(() => captureNow()),
  entry: () => void invoke("quick_entry", { show: null }).catch((e) => console.warn("[nebula] quick entry", e)),
};
const ROW: Record<HotkeyAction, { what: string; row: string }> = {
  capture: { what: "quick-capture hotkey", row: "quick-capture" },
  entry: { what: "Quick entry hotkey", row: "quick-entry" },
};

/** The hotkeys registered now, as quickEntry.ts's plan reads them. */
let registered: Binding[] = [];

/** Register what's wanted and drop what isn't (quickEntry.ts hotkeyPlan). It
 *  goes through one queue: an unregister still in flight (StrictMode's
 *  double effect, a quick change of key) would otherwise land after the
 *  next register and take the new hotkey with it. */
function applyHotkeys(wanted: Binding[]) {
  void hotkeys(async (gs) => {
    const plan = hotkeyPlan(registered, wanted);
    for (const key of plan.unregister) {
      await gs.unregister(key).catch(() => {});
      registered = registered.filter((b) => b.key !== key);
    }
    for (const b of plan.register) {
      try {
        // One left from before this page reloaded would refuse the register.
        if (await gs.isRegistered(b.key)) await gs.unregister(b.key);
        await gs.register(b.key, (e) => {
          if (e.state === "Pressed") ACTIONS[b.action]();
        });
        registered = [...registered, b];
      } catch (e) {
        const label = QUICK_CAPTURE_CHOICES.find((c) => c.value === b.key)?.label ?? hotkeyLabel(b.key);
        flashSetting(`Couldn't set the ${ROW[b.action].what} ${label}; another app may have it. Pick another in Settings.`, { tab: "Shortcuts", row: ROW[b.action].row });
        console.warn("[nebula] hotkey", b.key, e);
      }
    }
  }).catch(() => {});
}

type GlobalShortcut = typeof import("@tauri-apps/plugin-global-shortcut");
let hotkeyQueue: Promise<unknown> = Promise.resolve();

/** Run `fn` after every hotkey change queued before it has settled. */
function hotkeys<T>(fn: (gs: GlobalShortcut) => Promise<T>): Promise<T> {
  const next = hotkeyQueue.then(
    () => import("@tauri-apps/plugin-global-shortcut").then(fn),
    () => import("@tauri-apps/plugin-global-shortcut").then(fn),
  );
  hotkeyQueue = next.catch(() => {});
  return next;
}

/** Settings is recording a hotkey: none is registered until it's done, since
 *  the keys pressed are for it and a registered hotkey never reaches it. */
let recording = false;
export function recordingHotkey(on: boolean) {
  recording = on;
  syncHotkeys();
}

/** Register what's wanted as of now, not as of a render that may be behind. */
function syncHotkeys() {
  if (!isPreview()) applyHotkeys(recording ? [] : (JSON.parse(wantedNow()) as Binding[]));
}

/** The hotkeys Settings ask for, as one string: only they matter here, so
 *  select them rather than re-render on every store write. */
function wantedNow(): string {
  const p = getState().prefs;
  return JSON.stringify(wantedHotkeys({ quickCapture: quickCaptureKey(), quickEntry: p.quickEntry ?? QUICK_ENTRY_DEFAULT }));
}
function useWantedHotkeys(): string {
  return useSyncExternalStore(subscribe, wantedNow);
}
