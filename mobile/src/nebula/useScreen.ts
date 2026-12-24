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
import { observeScreen } from "./answerGate";
import { shownScreen, WAITING_EVERY_MS, type KeptScreen } from "./terminalAsk";

/** `screen`: undefined until the first read; null when it has no live
 *  terminal. Under another screen the last read stays (round 3), so coming
 *  back from the thread's terminal shows its question at once while it's
 *  read again; `fresh` is false until that read lands, and what answers it
 *  waits for it (another question may be up by now). Another thread, or
 *  read or not read now, never shows what was read before (shownScreen).
 *  `soon`: asked after each read, how soon to read again, or null for `every`. */
export function useScreen(hostId: string, agent: Agent | undefined, on: boolean, every = WAITING_EVERY_MS, soon?: (lines: string[] | null) => number | null): { screen: string[] | null | undefined; fresh: boolean } {
  const [kept, setKept] = useState<KeptScreen | undefined>(undefined);
  const focused = useIsFocused();
  const reading = on && focused;
  const key = `${hostId}\n${agent?.id ?? ""}\n${on}`;
  // A visit each time reading starts: what an earlier one read isn't fresh.
  const visit = useRef({ n: 0, at: "" });
  const at = reading ? key : "";
  if (visit.current.at !== at) visit.current = { n: visit.current.n + (at ? 1 : 0), at };
  const next = useRef(soon);
  next.current = soon;
  useEffect(() => {
    if (!agent || !reading) return;
    const n = visit.current.n;
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    const read = async () => {
      const lines = AppState.currentState === "active" ? await readScreen(hostId, agent).catch(() => null) : undefined;
      if (!live) return;
      if (lines !== undefined) {
        observeScreen(hostId, agent.id, lines);
        setKept({ key, visit: n, lines });
      }
      t = setTimeout(read, (lines !== undefined ? next.current?.(lines) : null) ?? every);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, agent?.alive, reading, every]);
  return shownScreen(kept, key, visit.current.n);
}
