// Has a finished worktree's leftovers cleared (S154): the servers its
// threads started, once it's gone from the list however that happened, and
// its build output too when its PR merged but it has to stay (prs.ts
// autoClean). load/sweep.rs checks it all again on the machine it's on.
import { useEffect } from "react";
import { worktreeRoot } from "./cleanupPolicy";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { gb } from "./machineLoad";
import { flash, getState, subscribe } from "./store";
import { askFor, goneWorktrees, otherCheckouts, stillGone, sweptNote, type SweepAsk, type Swept } from "./sweep";

/** A removal's updates come one by one: its threads' after its own, say. */
const SETTLE_MS = 3_000;

async function sweep(ask: SweepAsk, o: { gone: boolean; head: string | null }): Promise<void> {
  if (isPreview()) return;
  const s = getState();
  const others = otherCheckouts(s, ask);
  const siblings = Object.values(s.worktrees).filter((w) => !w.is_main && s.projects[w.project_id]?.repo_path === ask.repo && (s.machineOf[w.id] ?? null) === ask.machine);
  const root = worktreeRoot(siblings.map((w) => w.path));
  const r = await invokeOn<Swept>(ask.machine, "worktree_sweep", {
    sweep: { worktree: ask.worktree, repo: ask.repo, roots: root ? [root] : [], head: o.head, agents: ask.agents, others, gone: o.gone },
  });
  const note = sweptNote(r, ask, gb);
  if (note) flash(note, 6000);
}

// Nobody asked for it by hand, and an older server doesn't have it: a
// failure is logged, not shown.
const quietly = (job: Promise<void>, ask: SweepAsk) => job.catch((e) => console.warn(`[sweep] ${ask.worktree}: ${e}`));

/** A worktree whose PR merged at `head` and which stays. Its threads have
 *  all stopped (autoclean.ts `cleanable`). */
export function sweepMerged(worktreeId: string, head: string | null | undefined): Promise<void> {
  const ask = askFor(getState(), worktreeId);
  return ask && head ? quietly(sweep(ask, { gone: false, head }), ask) : Promise.resolve();
}

/** Mount once: sweeps after each worktree that goes. */
export function useSweepRunner() {
  useEffect(() => {
    let was = getState();
    return subscribe(() => {
      const now = getState();
      const gone = goneWorktrees(was, now);
      was = now;
      for (const ask of gone)
        setTimeout(() => {
          const still = stillGone(ask, getState());
          if (still) void quietly(sweep(still, { gone: true, head: null }), still);
        }, SETTLE_MS);
    });
  }, []);
}
