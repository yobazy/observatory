// Holds a Claude thread as waiting on you while its screen shows a question
// nebula has it working through. nebula hears of the question, then a
// background subagent's next tool call sets the thread back to running, and
// nothing says "waiting" again: the reader showed no question, and nothing
// flagged the thread. stallWatch.ts, which reads the screens of working
// threads anyway, hands each new one here. holds.ts keeps the hold over the
// daemon's news until the question leaves the screen, you answer it from the
// app, or the thread stops working.
import { statusChanged } from "./client";
import { seenWait } from "./holds";
import { readScreen } from "./screen";
import { getState, setState } from "./store";
import type { Agent } from "./types";
import { asksWhileWorking, stillAsks } from "./waitCheck.ts";

/** A question counts once a second look finds it too: a screen caught
 *  between redraws can still show one just answered. */
const AGAIN_MS = 1_000;

/** `lines` is what `a`'s screen shows now. True when it may ask something
 *  that couldn't be held yet, so the same screen is worth another look. */
export async function noteScreen(a: Agent, lines: string[]): Promise<boolean> {
  if (a.kind !== "claude") return false;
  if (getState().asks[a.id]) {
    if (!stillAsks(lines)) release(a.id);
    return false;
  }
  if (!asksWhileWorking(lines)) return false;
  await new Promise((r) => setTimeout(r, AGAIN_MS));
  const again = await readScreen(a).catch(() => null);
  const now = getState().agents[a.id];
  if (!again || !asksWhileWorking(again) || now?.status !== "running") return true;
  const next: Agent = { ...now, status: "needs_feedback" };
  setState((s) => ({ asks: { ...s.asks, [a.id]: true }, agents: { ...s.agents, [a.id]: next } }));
  statusChanged(next, "running");
  return false;
}

function release(id: string) {
  const now = getState().agents[id];
  // Back to working, unless nebula has it waiting as well.
  const back = now?.status === "needs_feedback" && !seenWait(now) ? { ...now, status: "running" as const } : null;
  setState((s) => {
    const asks = { ...s.asks };
    delete asks[id];
    return back ? { asks, agents: { ...s.agents, [id]: back } } : { asks };
  });
  if (back) statusChanged(back, "needs_feedback");
}
