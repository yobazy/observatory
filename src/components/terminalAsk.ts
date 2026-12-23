// What each thread stopped in its terminal asks, read off its screen for its
// row in Decisions. Kept by prompt, so a row that comes back says it at once.
import { useEffect, useState } from "react";
import { askLine } from "../nebula/askLine";
import { findQuestion, readScreen } from "../nebula/screen";
import type { Agent } from "../nebula/types";

const read = new Map<string, string>();
/** Tried again this often while its screen isn't up yet, a few times. */
const AGAIN_MS = 3_000;
const TRIES = 4;

export function useTerminalAsk(agent: Agent, on: boolean): string | null {
  const key = `${agent.id}:${agent.status_changed_at}`;
  const [, bump] = useState(0);
  useEffect(() => {
    if (!on || read.has(key)) return;
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    const go = async (left: number) => {
      const screen = await readScreen(agent, undefined, { unwrap: true }).catch(() => null);
      if (!live) return;
      const line = screen && askLine(findQuestion(screen));
      if (line) {
        if (read.size > 200) read.clear();
        read.set(key, line);
        bump((n) => n + 1);
      } else if (left) t = setTimeout(() => void go(left - 1), AGAIN_MS);
    };
    void go(TRIES);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // The key says which prompt; the agent's other fields don't change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on]);
  return on ? (read.get(key) ?? null) : null;
}
