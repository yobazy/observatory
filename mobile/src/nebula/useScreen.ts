// A thread's screen, read every moment while it waits (or every `every` ms
// while `on`), for its question's buttons (QuickAnswer.tsx on the desktop).
// Only while its screen is the one in front: each read is up to 48 KB and a
// headless xterm's parse, so none go on under the thread's terminal, a
// thread pushed over it, or another tab.
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import { readScreen } from "./screen";
import { WAITING_EVERY_MS } from "./terminalAsk";

/** undefined until the first read; null when it has no live terminal.
 *  Under another screen the last read stays (round 3), so coming back from
 *  the thread's terminal shows its question at once while it's read again. */
export function useScreen(hostId: string, agent: Agent | undefined, on: boolean, every = WAITING_EVERY_MS): string[] | null | undefined {
  const [screen, setScreen] = useState<string[] | null | undefined>(undefined);
  const focused = useIsFocused();
  const reading = on && focused;
  // Another thread, or read or not read now: what was read is forgotten.
  // Only losing focus keeps it.
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) setScreen(undefined);
    mounted.current = true;
  }, [hostId, agent?.id, on]);
  useEffect(() => {
    if (!agent || !reading) return;
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    const read = async () => {
      const lines = AppState.currentState === "active" ? await readScreen(hostId, agent).catch(() => null) : undefined;
      if (!live) return;
      if (lines !== undefined) setScreen(lines);
      t = setTimeout(read, every);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, agent?.id, agent?.alive, reading, every]);
  return screen;
}
