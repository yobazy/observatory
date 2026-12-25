// replyMerge.ts wired to the app: a worktree's own pull request, asked of
// GitHub now, and merged as its Merge button does.
import { mayMerge } from "./blockDo";
import { mergePr, refreshPrs } from "./prs";
import type { ReplyMergeDeps } from "./replyMerge";
import { getState } from "./store";

const LOOKS = 20;
const LOOK_MS = 500;

export function mergeDeps(worktree: string, number: number): ReplyMergeDeps {
  const may = () => mayMerge(number, getState().worktrees[worktree], getState().prs[worktree]);
  return {
    look: async () => {
      if (!may().ok) return may();
      const asked = Date.now();
      // A look already on its way may have left before this: then it's asked again.
      for (let i = 0; i < LOOKS; i++) {
        await refreshPrs([worktree]);
        if ((getState().prs[worktree]?.at ?? 0) >= asked) return may();
        await new Promise((r) => setTimeout(r, LOOK_MS));
      }
      return { ok: false, why: "GitHub didn't answer, so nothing merged. Try again in a moment." };
    },
    merge: async (commit) => {
      const s = getState();
      const wt = s.worktrees[worktree];
      const known = s.prs[worktree];
      if (!wt || known?.kind !== "found" || known.pr.number !== number || known.pr.headOid !== commit) throw new Error(`#${number} changed, so nothing merged. Close this and look again.`);
      return mergePr(wt, known.pr);
    },
  };
}
