// The question on a lead's screen (a permission prompt, a choice, or a
// trust question before its first turn), read every couple of seconds so
// its chat can show it and answer it in place. Moved out of
// ProjectChat.tsx, which is at its line limit.
import { useEffect, useState } from "react";
import { findQuestion, readScreen, type Question } from "../nebula/screen";
import type { Agent } from "../nebula/types";

const SCREEN_MS = 2_000;

/** The question on the lead's screen while `on`, read every couple of
 *  seconds; null when there's none. */
export function useScreenAsk(agent: Agent, on: boolean): Question | null {
  const [q, setQ] = useState<Question | null>(null);
  useEffect(() => {
    if (!on || !agent.alive) {
      setQ(null);
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    // Each read waits for the last, so a slow daemon can't pile them up.
    const read = async () => {
      if (!document.hidden) {
        const lines = await readScreen(agent).catch(() => null);
        if (!live) return;
        setQ(lines ? findQuestion(lines) : null);
      }
      timer = setTimeout(read, SCREEN_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // Re-reading on every agent update would restart the poll each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.id, agent.alive, on]);
  return q;
}
