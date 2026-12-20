// What a worktree's PR lookup leaves the app knowing (prs.ts). Kept free of
// the app so its tests run under plain Node.
import type { PrState } from "./prs";

/** The lookup's answer, or what was known when gh couldn't say: a merged PR
 *  stays merged, and forgetting it for the half hour until the next look had
 *  a lead told that it hadn't. Only for the same branch: a checkout moved to
 *  another one has another PR, or none. */
export function afterLookup(was: PrState | undefined, now: PrState): PrState {
  if (now.kind !== "unavailable" || was?.kind !== "found" || was.pr.state !== "merged" || was.branch !== now.branch) return now;
  return { ...was, at: now.at };
}
