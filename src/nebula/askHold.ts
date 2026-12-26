// Holds a Claude thread as waiting on you while its screen shows a question
// nebula has it working through, or finished at. nebula hears of the question,
// then a background subagent's next tool call sets the thread back to running;
// or an agent CLI the thread ran itself (codex exec, claude -p) reports its own
// end as the thread's, and from then on nebula takes the thread's own hooks
// for a stranger's. Nothing says "waiting" again: the reader showed no
// question, and nothing flagged the thread. stallWatch.ts, which reads these
// threads' screens, hands each new one here. holds.ts keeps the hold over the
// daemon's news until the question leaves the screen, you answer it from the
// app, or the thread stops working.
import { statusChanged } from "./client";
import { seenWait } from "./holds";
import { updateBadge } from "./notify";
import { readScreen } from "./screen";
import { getState, setState } from "./store";
import { forgetKeys } from "./typed";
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
  if (!again || !asksWhileWorking(again) || (now?.status !== "running" && now?.status !== "finished")) return true;
  const from = now.status;
  const next: Agent = { ...now, status: "needs_feedback" };
  setState((s) => ({ asks: { ...s.asks, [a.id]: from }, agents: { ...s.agents, [a.id]: next } }));
  statusChanged(next, from);
  return false;
}

function release(id: string) {
  const now = getState().agents[id];
  // Back to what nebula has it as, unless that's waiting as well.
  const was = getState().asks[id];
  const back = now?.status === "needs_feedback" && !seenWait(now) ? { ...now, status: was } : null;
  setState((s) => {
    const asks = { ...s.asks };
    delete asks[id];
    return back ? { asks, agents: { ...s.agents, [id]: back } } : { asks };
  });
  // One nebula has finished did so before it asked: that's no news to tell.
  if (back?.status === "finished") {
    forgetKeys(id);
    updateBadge();
  } else if (back) statusChanged(back, "needs_feedback");
}
