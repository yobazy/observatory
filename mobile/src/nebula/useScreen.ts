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
import { same } from "@/lib/same";

/** `read` turns the screen into what the caller draws, so a read that says
 *  the same draws nothing; it's also handed what the read before it said.
 *  `screen`: undefined until the first read; null when it has no live
 *  terminal. A read that fails changes nothing: what was read stays, and is
 *  checked again before anything answers it. Under another screen the last read stays (round 3), so coming
 *  back from the thread's terminal shows its question at once while it's
 *  read again; `fresh` is false until that read lands, and what answers it
 *  waits for it (another question may be up by now). Another thread, or
 *  read or not read now, never shows what was read before (shownScreen).
 *  `soon`: asked after each read, how soon to read again, or null for `every`. */
export function useScreen<T>(hostId: string, agent: Agent | undefined, on: boolean, every: number | undefined, read: (lines: string[], before: T | null) => T, soon?: (lines: string[] | null) => number | null): { screen: T | null | undefined; fresh: boolean } {
  const [kept, setKept] = useState<KeptScreen<T> | undefined>(undefined);
  /** What's kept now, for the next read to go by. */
  const last = useRef(kept);
  const reader = useRef(read);
  reader.current = read;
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
    const look = async () => {
      const asked = Date.now();
      const lines = AppState.currentState === "active" ? await readScreen(hostId, agent).catch(() => undefined) : undefined;
      if (!live) return;
      if (lines !== undefined) {
        observeScreen(hostId, agent.id, lines, asked);
        const was = last.current?.key === key ? last.current : undefined;
        const now = { key, visit: n, lines: lines && reader.current(lines, was?.lines ?? null) };
        // It says what it said: nothing to draw again.
        if (!was || was.visit !== n || !same(was.lines, now.lines)) setKept((last.current = now));
      }
      t = setTimeout(look, (lines !== undefined ? next.current?.(lines) : null) ?? every ?? WAITING_EVERY_MS);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, agent?.alive, reading, every]);
  return shownScreen(kept, key, visit.current.n);
}
