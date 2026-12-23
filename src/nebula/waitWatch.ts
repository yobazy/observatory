// Shows a Claude thread's wait on you once its screen or hooks show it
// (waitCheck.ts). Until then holds.ts keeps it working, so a late or
// borrowed needs_feedback from nebula flags nothing, notifies nothing and
// tells its lead nothing.
import { useEffect } from "react";
import { statusChanged } from "./client";
import { unseenWaits, waitSeen } from "./holds";
import { pickLive } from "./programStatus.ts";
import { readScreen } from "./screen";
import { getState, setState } from "./store";
import { checkWait } from "./waitCheck.ts";

const POLL_MS = 1_500;
/** Agents with a read still out, so a slow one isn't stacked on. */
const busy = new Set<string>();

async function check(id: string, since: number) {
  const a = getState().agents[id];
  if (!a || a.status_changed_at !== since) return;
  const screen = await readScreen(a).catch(() => null);
  const live = getState().live[id];
  if (checkWait({ since, screen, report: pickLive(live?.hook, live?.osc) }) !== "waiting") return;
  // Re-read after the await: nebula may have moved it on meanwhile.
  const now = getState().agents[id];
  if (!now || now.status_changed_at !== since || !unseenWaits().some((w) => w.id === id && w.since === since)) return;
  waitSeen(id, since);
  const from = now.status;
  const next = { ...now, status: "needs_feedback" as const };
  setState((s) => ({ agents: { ...s.agents, [id]: next } }));
  if (from !== next.status) statusChanged(next, from);
}

/** Mount once, in the main window (`on`). */
export function useWaitWatch(on = true) {
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => {
      for (const { id, since } of unseenWaits()) {
        if (busy.has(id)) continue;
        busy.add(id);
        void check(id, since).finally(() => busy.delete(id));
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [on]);
}
