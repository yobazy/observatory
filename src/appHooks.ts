// App-wide hooks App.tsx mounts once: what the main column shows, and
// keeping the clock and the overlay views in step with the store.
import { useEffect, useState } from "react";
import { useActivityPolling } from "./nebula/activity";
import { useAutomationsPolling } from "./nebula/automationsLoad";
import { trackRecent } from "./nebula/recentThreads";
import { useTaskReports } from "./nebula/sharedTaskStore";
import { flash, getState, setState, subscribe } from "./nebula/store";
import { termFont, zoomed } from "./nebula/termfont";
import { savePrefs } from "./nebula/theme";
import { useTabKeys } from "./nebula/threadTabsStore";
import { useThreadWindows } from "./nebula/threadWindows";
import { useBudgetWatch } from "./nebula/budget";
import { useUsagePolling } from "./nebula/usage";
import { usePlanReports } from "./nebula/workspaceRun";

export type ColumnMode = "single" | "grid" | "map";

/** What the terminal column shows: the open thread's cards, the grid (⌘G)
 *  or the map (⇧⌘G), remembered across launches. The grid and the map are
 *  each other's off switch. */
export function useColumnMode(): [ColumnMode, (v: ColumnMode | ((m: ColumnMode) => ColumnMode)) => void] {
  const [mode, setMode] = useState<ColumnMode>(() => {
    try {
      if (localStorage.getItem("observatory.mapMode") === "1") return "map";
      return localStorage.getItem("observatory.grid") === "1" ? "grid" : "single";
    } catch {
      return "single";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("observatory.grid", mode === "grid" ? "1" : "0");
      localStorage.setItem("observatory.mapMode", mode === "map" ? "1" : "0");
    } catch {
      // A convenience: it resets to one terminal next launch.
    }
  }, [mode]);
  return [mode, setMode];
}

/** The threads you go between: the ones open before (⌘[), the tabs, and
 *  those in windows of their own. */
export function useOpenThreads() {
  useEffect(trackRecent, []);
  useTabKeys();
  useThreadWindows();
}

/** Keeps `state.minute` current, for views that expire with the clock. */
export function useMinuteClock() {
  useEffect(() => {
    const t = setInterval(() => {
      const minute = Math.floor(Date.now() / 60_000);
      if (minute !== getState().minute) setState({ minute });
    }, 10_000);
    return () => clearInterval(t);
  }, []);
}

/** Picking a project or session anywhere (the sidebar, ⌘J, a new task, a
 *  notification) means you want to see it: leave usage or settings. One that
 *  moved as a machine's list landed wasn't picked: nebula no longer had it. */
export function useLeaveUsageOnSelect() {
  useEffect(() => {
    let { selectedProject, selectedSession, snapshots } = getState();
    return subscribe(() => {
      const s = getState();
      const landed = s.snapshots !== snapshots;
      snapshots = s.snapshots;
      if (s.selectedProject !== selectedProject || s.selectedSession !== selectedSession) {
        selectedProject = s.selectedProject;
        selectedSession = s.selectedSession;
        if (s.view !== "sessions" && !landed) setState({ view: "sessions" });
      }
    });
  }, []);
}

/** ⌘+, ⌘− and ⌘0: the terminal's text size; the rest of the app keeps its
 *  size. Whether `e` was one of them. */
export function textSizeKey(e: KeyboardEvent): boolean {
  const by = e.key === "=" || e.key === "+" ? 1 : e.key === "-" ? -1 : e.key === "0" && !e.shiftKey ? 0 : null;
  if (by === null) return false;
  const { prefs } = getState();
  const size = zoomed(prefs, by);
  if (size !== termFont(prefs).size) void savePrefs({ ...prefs, terminalFontSize: size });
  flash(`Terminal text ${size} pt`, 1200);
  return true;
}

/** What the main window keeps reading for its views: agents' usage,
 *  automations, what's running, and the step reports of plans; and the
 *  budgets that usage goes against. */
export function useReads() {
  useUsagePolling();
  useBudgetWatch();
  useAutomationsPolling();
  useActivityPolling();
  useTaskReports();
  usePlanReports();
}
