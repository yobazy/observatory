// What a thread's terminal asks, while it's on screen (S78): read every
// moment while the thread waits on you, and every few seconds while it
// works, since a prompt nebula doesn't hear about (some CLIs' approvals)
// leaves it "working". While it works only a question with choices counts,
// and only once two reads in a row agree, so a screen mid-redraw doesn't
// flash one up (the second soon after the first). The thread's live line
// (liveLine.ts) is read from the same screen, so a thread asks for it every
// 2 s while it works; a lead's chat, which only wants the prompt, every 3 s.
// A read that says what the last one did draws nothing.
// Never while another screen is over it (useScreen.ts).
import { useState } from "react";
import type { Agent } from "@shared/nebula/types";
import { useScreen } from "./useScreen";
import { readLive, type LiveLine } from "./liveLine";
import { confirmSoon, readAsk, screenEvery, type TerminalAsk } from "./terminalAsk";
import { same } from "@/lib/same";

/** What a read of the screen says. */
export interface Seen {
  ask: TerminalAsk | null;
  /** The read before it asked the same question. */
  steady: boolean;
  live: LiveLine | null;
}

/** Which live line to read: none, without its running time (which ticks at
 *  every read), or with it. */
export type LiveKind = "none" | "line" | "timed";

export const seeing =
  (kind: LiveKind) =>
  (lines: string[], before: Seen | null): Seen => {
    const ask = readAsk(lines);
    const live = kind === "none" ? null : readLive(lines);
    return { ask, steady: ask?.kind === "question" && same(ask, before?.ask), live: live && kind === "line" ? { ...live, took: null } : live };
  };

/** `workingMs`: how often to read it while it works. `fresh`: read since
 *  it came back in front, so its answer buttons may be tapped (useScreen). */
export function useTerminalAsk(hostId: string, agent: Agent | undefined, workingMs = 3_000, line: LiveKind = "none"): { live: LiveLine | null; ask: TerminalAsk | null; fresh: boolean } {
  const waiting = agent?.status === "needs_feedback";
  const working = agent?.status === "running" && !!agent.alive;
  const every = screenEvery(agent, workingMs);
  const [soon] = useState(confirmSoon);
  const { screen, fresh } = useScreen(hostId, agent, every !== null, every ?? undefined, seeing(line), working ? soon : undefined);
  const ask = screen && (waiting || (working && screen.steady)) ? screen.ask : null;
  return { live: screen?.live ?? null, ask, fresh };
}
