// Remove… on a left-over worktree (DeskLeft.tsx), with git's last word before
// and after the project's archive script.
import { gitKeeps } from "./cleanupRunner";
import { cleanUp } from "./prs";
import { getState } from "./store";

/** Remove a worktree main or its PR has everything from, after git's word. */
export async function removeLeft(id: string) {
  const s = getState();
  const wt = s.worktrees[id];
  const g = s.git[id];
  const pr = s.prs[id];
  if (!wt || !g || "error" in g) throw new Error("its git state isn't known right now");
  const keeps = async () => {
    const keep = await gitKeeps(wt, { head: g.head, merged: true, anyLocalFiles: (s.prefs.cleanup?.keepWhen ?? "any-local-files") === "any-local-files" });
    const busy = Object.values(getState().agents).some((a) => a.worktree_id === id && !a.archived && ["fresh", "running", "needs_feedback"].includes(a.status));
    return keep ?? (busy ? "a thread is working in it now" : null);
  };
  const keep = await keeps();
  if (keep) throw new Error(`It stays: ${keep}`);
  // Asked again once the project's archive script has run.
  await cleanUp(wt, false, pr?.kind === "found" && pr.pr.state === "merged" && g.baseAhead !== 0, `Removed ${wt.branch}`, { at: g.head ?? undefined, last: keeps });
}
