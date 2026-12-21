// Has a finished worktree's leftovers cleared (S154): the servers its
// threads started, once it's gone from the list however that happened. One
// whose PR merged and has to stay is tidied by its own machine (autoclean/).
// load/sweep.rs checks it all again on the machine it's on.
import { useEffect } from "react";
import { worktreeRoot } from "./cleanupPolicy";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { gb } from "./machineLoad";
import { flash, getState, subscribe } from "./store";
import { goneWorktrees, otherCheckouts, stillGone, sweptNote, type SweepAsk, type Swept } from "./sweep";

/** A removal's updates come one by one: its threads' after its own, say. */
const SETTLE_MS = 3_000;

async function sweep(ask: SweepAsk): Promise<void> {
  if (isPreview()) return;
  const s = getState();
  const others = otherCheckouts(s, ask);
  const siblings = Object.values(s.worktrees).filter((w) => !w.is_main && s.projects[w.project_id]?.repo_path === ask.repo && (s.machineOf[w.id] ?? null) === ask.machine);
  const root = worktreeRoot(siblings.map((w) => w.path));
  const r = await invokeOn<Swept>(ask.machine, "worktree_sweep", {
    sweep: { worktree: ask.worktree, repo: ask.repo, roots: root ? [root] : [], head: null, agents: ask.agents, others, gone: true },
  });
  const note = sweptNote(r, ask, gb);
  if (note) flash(note, 6000);
}

// Nobody asked for it by hand, and an older server doesn't have it: a
// failure is logged, not shown.
const quietly = (job: Promise<void>, ask: SweepAsk) => job.catch((e) => console.warn(`[sweep] ${ask.worktree}: ${e}`));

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
          if (still) void quietly(sweep(still), still);
        }, SETTLE_MS);
    });
  }, []);
}
