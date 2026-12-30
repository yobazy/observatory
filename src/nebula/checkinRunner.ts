// Sends the check-ins checkin.ts decides on: a minute's sweep over finished
// threads whose last reply says something is still running, asking each for
// a status card once its half hour is up (what you chose per thread is in
// checkinStore.ts).
import { useEffect, useSyncExternalStore } from "react";
import { followUp } from "./actions";
import { allCards } from "./cards";
import { draftFor } from "./drafts";
import { allLeadIds } from "./workspaceLead";
import { isIdle } from "./queue";
import { getState, subscribe } from "./store";
import { logUse } from "./uselog";
import { readingOf, readTurn } from "./verdicts";
import { CHECK_IN_EVERY_MS, CHECK_IN_PROMPT, nextCheckIn, prune, STALE_MS, watching } from "./checkin";
import { checkIns, putCheckIn, watchCheckIns, writeCheckIns } from "./checkinStore";
import type { Chip } from "./replycard";
import type { Agent } from "./types";

/** A dev build can be told a shorter wait, to try it in the sandbox:
 *  `VITE_CHECK_IN_MS=60000 scripts/sandbox.sh app`. */
function every(): number {
  const ms = import.meta.env.DEV ? Number(import.meta.env.VITE_CHECK_IN_MS) : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : CHECK_IN_EVERY_MS;
}

/** Turn a thread's check-ins on or off. On starts the half hour again. */
export function setCheckIn(id: string, on: boolean) {
  putCheckIn(id, on ? { on: true, sent: Date.now() } : { on: false });
  logUse("checkin.toggle", { on });
}

/** For the Read view: whether the thread is checked in on, and when the
 *  next one goes (null when none will). */
export function useCheckIn(agent: Agent, verdict: Chip | null | undefined, last: number | null | undefined) {
  const c = useSyncExternalStore(watchCheckIns, checkIns)[agent.id];
  return { on: watching(verdict, c), next: nextCheckIn(verdict, c, last, Date.now(), every()) };
}

let sweeping = false;

async function sweep() {
  const s = getState();
  if (sweeping || !s.loaded || s.link.state !== "connected") return;
  sweeping = true;
  try {
    const now = Date.now();
    const gap = every();
    const leads = allLeadIds(allCards(), s.prefs);
    const tried = Object.values(s.agents).filter(
      (a) =>
        !a.archived &&
        a.status === "finished" &&
        !leads.has(a.id) &&
        (checkIns()[a.id]?.on === true || now - a.status_changed_at < STALE_MS + gap),
    );
    for (const a of tried) {
      await readTurn(a);
      const now2 = Date.now();
      const fresh = getState().agents[a.id];
      const r = fresh ? readingOf(fresh) : undefined;
      if (!fresh || !r) continue;
      const c = checkIns()[a.id];
      // A reply that stopped saying "running" ends the run of check-ins;
      // the next one that says it starts a fresh count.
      if (!watching(r.verdict, c)) {
        if (c?.count) putCheckIn(a.id, c.on === undefined ? null : { on: c.on });
        continue;
      }
      const next = nextCheckIn(r.verdict, c, r.last, now2, gap);
      if (next == null || now2 < next) continue;
      // Not over something you're writing or have queued for it.
      if (!isIdle(fresh) || draftFor(a.id) || getState().queue[a.id]?.length) continue;
      putCheckIn(a.id, { ...c, sent: now2, count: (c?.count ?? 0) + 1 });
      logUse("checkin.sent", { count: (c?.count ?? 0) + 1 });
      try {
        await followUp(fresh, CHECK_IN_PROMPT, { select: false, background: true });
      } catch {
        // Tried again in half an hour.
      }
    }
    const kept = prune(checkIns(), (id) => !!getState().agents[id]);
    if (Object.keys(kept).length !== Object.keys(checkIns()).length) writeCheckIns(kept);
  } finally {
    sweeping = false;
  }
}

/** Mount once: sweeps each minute once the daemon's connected. */
export function useCheckInRunner() {
  useEffect(() => {
    let started = false;
    const off = subscribe(() => {
      if (getState().loaded && !started) {
        started = true;
        void sweep();
      }
    });
    const tick = setInterval(() => void sweep(), Math.min(60_000, Math.max(5_000, every() / 4)));
    return () => {
      off();
      clearInterval(tick);
    };
  }, []);
}
