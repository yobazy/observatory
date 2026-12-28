// System appearance as iOS changes it: the app's styles are built at launch,
// so it starts again to follow. Back after a while on Home with nothing on
// its way, it does that by itself; otherwise it says so and you tap.
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { usePathname } from "expo-router";
import { followsSystem, systemStyle } from "./nativePhone";
import { restart } from "./restart";
import { homeDraft, homeOut } from "@/nebula/homeDesk";
import { keeps } from "@/nebula/laterSend";
import { goingNow } from "@/nebula/outbox";
import { toast } from "@/nebula/toast";
import { APPEARANCE, isLight } from "@/theme";

/** Away this long, you aren't in the middle of something. */
const LONG_MS = 10 * 60_000;

/** What to do about iOS being light or dark now. */
export function follow(o: { choice: string; os: "light" | "dark" | null; light: boolean; away: number; home: boolean; busy: boolean }): "nothing" | "restart" | "offer" {
  if (o.choice !== "system" || !o.os || (o.os === "light") === o.light) return "nothing";
  return o.away >= LONG_MS && o.home && !o.busy ? "restart" : "offer";
}

export function useFollowSystem() {
  const path = usePathname();
  const at = useRef(path);
  at.current = path;
  useEffect(() => {
    if (!followsSystem) return;
    let left = 0;
    let offered: string | null = null;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") left = Date.now();
      if (s !== "active") return;
      const os = systemStyle();
      const busy = goingNow() || keeps().length > 0 || !!homeDraft().trim() || homeOut.current.some((o) => o.state !== "started");
      const what = follow({ choice: APPEARANCE, os, light: isLight, away: left ? Date.now() - left : 0, home: at.current === "/", busy });
      if (what === "nothing") offered = null;
      if (what === "restart") return void restart();
      if (what !== "offer" || offered === os) return;
      offered = os;
      toast(`iOS is ${os} now`, undefined, false, { label: "Switch", run: () => void restart() });
    });
    return () => sub.remove();
  }, []);
}
