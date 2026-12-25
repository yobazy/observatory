// Home's usage counts (clock.ts) wired to the app: noted as any workflow
// metric is, so Settings › Privacy turns them off with the rest.
import { getState, subscribe } from "../store";
import { metricsOn, track } from "../metricsDesktop";
import { HubClock } from "./clock";

const KEY = "observatory.home.counted";
export const counts = new HubClock({
  on: () => metricsOn(getState().prefs),
  track,
  now: Date.now,
  load: () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  save: (raw) => {
    try {
      localStorage.setItem(KEY, raw);
    } catch {
      // Counted for this visit.
    }
  },
});

// Turned off, what was kept goes at once.
subscribe(() => void counts.allowed());

/** While Home is up: whether you're there, by the window and your hands. */
export function watchPresence(): () => void {
  const touch = () => counts.touch();
  const front = () => counts.here(document.visibilityState === "visible" && document.hasFocus());
  const away = () => counts.here(false);
  const hands = ["keydown", "pointerdown", "pointermove", "wheel"] as const;
  for (const h of hands) window.addEventListener(h, touch, { capture: true, passive: true });
  window.addEventListener("focus", front);
  window.addEventListener("blur", away);
  document.addEventListener("visibilitychange", front);
  front();
  return () => {
    for (const h of hands) window.removeEventListener(h, touch, { capture: true });
    window.removeEventListener("focus", front);
    window.removeEventListener("blur", away);
    document.removeEventListener("visibilitychange", front);
  };
}
