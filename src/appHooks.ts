// App-wide hooks App.tsx mounts once: what the main column shows, and
// keeping the clock, the sky and the overlay views in step with the store.
import { useEffect, useState } from "react";
import { getState, setState, subscribe, useAppState } from "./nebula/store";
import { followClock } from "./nebula/sky";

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

/** In the default dark mode the night blue follows the time of day (sky.ts). */
export function useSky() {
  const { mode } = useAppState();
  useEffect(() => (mode === "dark" ? followClock() : undefined), [mode]);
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
 *  notification) means you want to see it: leave usage or settings. */
export function useLeaveUsageOnSelect() {
  useEffect(() => {
    let { selectedProject, selectedSession } = getState();
    return subscribe(() => {
      const s = getState();
      if (s.selectedProject !== selectedProject || s.selectedSession !== selectedSession) {
        selectedProject = s.selectedProject;
        selectedSession = s.selectedSession;
        if (s.view !== "sessions") setState({ view: "sessions" });
      }
    });
  }, []);
}
