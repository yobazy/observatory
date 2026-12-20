// Whether a worktree's work is all in main or in a merged PR, asked of
// GitHub when the app's own record doesn't say so (S31's REMOVE): its PRs are
// kept in memory, so after a restart it knows none, and a checkout on no
// branch has none to look up. Decided by the commit checked out, not by the
// branch's name. The pure part, kept free of the app so its tests run under
// plain Node; gh/landed.rs asks.

export interface LandedFacts {
  /** The commit checked out. */
  head: string;
  /** GitHub has that commit. */
  known: boolean;
  /** The default branch has it. */
  inMain: boolean;
  /** PRs of this repo it's part of, or whose branch has the checkout's name. `holds`: their final head has the commit. */
  prs: { number: number; state: string; holds: boolean }[];
}

/** Why the worktree's work isn't known to have landed, or null when it has. */
export function landedRefusal(f: LandedFacts): string | null {
  if (!/^[0-9a-f]{40,64}$/.test(f.head)) return "git didn't say which commit it's at";
  if (f.known && (f.inMain || f.prs.some((p) => p.state === "MERGED" && p.holds))) return null;
  const commit = `its last commit (${f.head.slice(0, 7)})`;
  if (!f.known) return `${commit} isn't on GitHub, so nothing there has it`;
  const held = f.prs.find((p) => p.holds);
  if (held?.state === "OPEN") return `${commit} is in #${held.number}, which is still open`;
  if (held) return `${commit} is in #${held.number}, which was closed without merging`;
  const merged = f.prs.find((p) => p.state === "MERGED");
  if (merged) return `${commit} isn't in what #${merged.number} merged`;
  return `${commit} isn't in main or in a merged PR`;
}
