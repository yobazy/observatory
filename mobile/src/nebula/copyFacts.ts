// What each checkout on no branch is a copy of, as the phone keeps it, and
// what its lists call a checkout: the shared words
// (`@shared/nebula/copyName`), as on the desktop. copies.ts asks the machine.
// Kept free of React Native so the lists' rules run under plain tests.
import { isDetached } from "@shared/nebula/branches";
import { copyCommit, copyName, type CopyFacts } from "@shared/nebula/copyName";
import type { Agent, Worktree } from "@shared/nebula/types";

let facts: ReadonlyMap<string, CopyFacts> = new Map();
const subs = new Set<() => void>();

export const copyKey = (hostId: string, wt: Worktree) => `${hostId}\n${wt.project_id}\n${copyCommit(wt)}`;
export const allCopies = () => facts;
export const onCopies = (fn: () => void) => (subs.add(fn), () => void subs.delete(fn));

export function noteCopies(more: readonly [string, CopyFacts][]) {
  facts = new Map([...facts, ...more]);
  subs.forEach((f) => f());
}

/** What a checkout is called: its branch, or what it's a copy of. */
export function treeName(hostId: string | undefined, wt: Worktree, agents: Record<string, Agent> = {}): string {
  if (!isDetached(wt)) return wt.branch;
  return copyName(wt, hostId ? facts.get(copyKey(hostId, wt)) : undefined, Object.values(agents).filter((a) => a.worktree_id === wt.id));
}
