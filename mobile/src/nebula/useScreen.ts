// A thread's screen, read every moment while it waits (or every `every` ms
// while `on`), for its question's buttons (QuickAnswer.tsx on the desktop).
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { readScreen } from "./screen";

const EVERY_MS = 1_500;

/** undefined until the first read; null when it has no live terminal. */
export function useScreen(hostId: string, agent: Agent | undefined, on: boolean, every = EVERY_MS): string[] | null | undefined {
  const [screen, setScreen] = useState<string[] | null | undefined>(undefined);
  useEffect(() => {
    if (!agent || !on) return setScreen(undefined);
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
  }, [hostId, agent?.id, agent?.alive, on, every]);
  return screen;
}
