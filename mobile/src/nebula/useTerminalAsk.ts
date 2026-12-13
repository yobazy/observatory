// What a thread's terminal asks, while it's on screen (S78): read every
// moment while the thread waits on you, and every few seconds while it
// works, since a prompt nebula doesn't hear about (some CLIs' approvals)
// leaves it "working". While it works only a question with choices counts,
// and only once two reads in a row agree, so a screen mid-redraw doesn't
// flash one up. The screen itself is handed back too: the thread's live
// line (liveLine.ts) is read from it, every 2 s while it works.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Agent } from "@shared/nebula/types";
import { useScreen } from "./useScreen";
import { readAsk, type TerminalAsk } from "./terminalAsk";

const sameAsk = (a: TerminalAsk | null, b: TerminalAsk | null) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

export function useTerminalAsk(hostId: string, agent: Agent | undefined): { screen: string[] | null | undefined; ask: TerminalAsk | null } {
  const waiting = agent?.status === "needs_feedback";
  const working = agent?.status === "running" && !!agent.alive;
  const screen = useScreen(hostId, agent, waiting || working, waiting ? 1_500 : 2_000);
  const read = useMemo(() => (screen ? readAsk(screen) : null), [screen]);
  // Each read is a new screen: a question counts once the one before agreed.
  const prev = useRef<TerminalAsk | null>(null);
  const [steady, setSteady] = useState<TerminalAsk | null>(null);
  useEffect(() => {
    const question = read?.kind === "question" ? read : null;
    setSteady(sameAsk(question, prev.current) ? question : null);
    prev.current = question;
  }, [read]);
  return { screen, ask: waiting ? read : working ? steady : null };
}
