// The time now, for the ages a list shows: moved on each minute while it's
// on screen, and as it comes back. Rows are handed it, so one that nothing
// else changed still says how long it's been.
import { useEffect, useState } from "react";
import { AppState } from "react-native";

const MINUTE = 60_000;

export function useMinute(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    // Back within half a minute: every age still reads as it did.
    const tick = () => setNow((was) => (Date.now() - was < MINUTE / 2 ? was : Date.now()));
    tick();
    const t = setInterval(tick, MINUTE);
    const app = AppState.addEventListener("change", (s) => s === "active" && tick());
    return () => {
      clearInterval(t);
      app.remove();
    };
  }, [on]);
  return now;
}
