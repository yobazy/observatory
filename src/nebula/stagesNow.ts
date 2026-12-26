// The stages board's cards (stages.ts) from the app's state: for the board
// (Stages.tsx) and a lead's desk (S149).
import { named } from "./copies";
import { ASK_FACTS, groupsNow } from "./itemsNow";
import { stageCards, type StageCard, type StagePr } from "./stages";
import { listedProject, threadAgents, type State } from "./store";
import { threadTagsOf } from "./threadtags";
import { staleMs } from "./triage";

/** The board's cards from the app's state now. */
export function cardsOf(s: State, now: number): StageCard[] {
  const prs: Record<string, StagePr | null> = {};
  const lastCommit: Record<string, number> = {};
  for (const id of Object.keys(s.worktrees)) {
    const p = s.prs[id];
    prs[id] = p?.kind === "found" ? p.pr : null;
    const g = s.git[id];
    if (g && !("error" in g) && g.lastCommit) lastCommit[id] = g.lastCommit.time * 1000;
  }
  return stageCards({
    worktrees: Object.values(s.worktrees).map(named),
    threads: threadAgents(s).map((a) => ({ ...a, tags: threadTagsOf(s.prefs, a.id) })),
    prs,
    lastCommit,
    held: new Set(Object.keys(s.limits)),
    stalled: new Set(Object.keys(s.stalls)),
    listedAs: (id) => listedProject(s, id),
    staleMs: staleMs(s.prefs.triageStaleDays),
    now,
    groups: groupsNow(s),
    asks: ASK_FACTS,
  });
}
