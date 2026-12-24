// What a thread's terminal asks, while it's on screen (S78): read every
// moment while the thread waits on you, and every few seconds while it
// works, since a prompt nebula doesn't hear about (some CLIs' approvals)
// leaves it "working". While it works only a question with choices counts,
// and only once two reads in a row agree, so a screen mid-redraw doesn't
// flash one up (the second soon after the first). The screen itself is handed back too: the thread's live
// line (liveLine.ts) is read from it, so a thread asks for it every 2 s
// while it works; a lead's chat, which only wants the prompt, every 3 s.
// Never while another screen is over it (useScreen.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import type { Agent } from "@shared/nebula/types";
import { useScreen } from "./useScreen";
import { confirmSoon, readAsk, screenEvery, type TerminalAsk } from "./terminalAsk";

const sameAsk = (a: TerminalAsk | null, b: TerminalAsk | null) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/** `workingMs`: how often to read it while it works. `fresh`: read since
 *  it came back in front, so its answer buttons may be tapped (useScreen). */
export function useTerminalAsk(hostId: string, agent: Agent | undefined, workingMs = 3_000): { screen: string[] | null | undefined; ask: TerminalAsk | null; fresh: boolean } {
  const waiting = agent?.status === "needs_feedback";
  const working = agent?.status === "running" && !!agent.alive;
  const every = screenEvery(agent, workingMs);
  const [soon] = useState(confirmSoon);
  const { screen, fresh } = useScreen(hostId, agent, every !== null, every ?? undefined, working ? soon : undefined);
  const read = useMemo(() => (screen ? readAsk(screen) : null), [screen]);
  // Each read is a new screen: a question counts once the one before agreed.
  const prev = useRef<TerminalAsk | null>(null);
  const [steady, setSteady] = useState<TerminalAsk | null>(null);
  useEffect(() => {
    const question = read?.kind === "question" ? read : null;
    setSteady(sameAsk(question, prev.current) ? question : null);
    prev.current = question;
  }, [read]);
  return { screen, ask: waiting ? read : working ? steady : null, fresh };
}
