// leadMerge.ts wired to the app: a lead's MERGE and ASK merge look the PR up
// on GitHub from the project's main checkout, on whichever machine that is
// (remoteRoute.ts goes by its path).
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { askRefusal, foldRepoPr, mergeByNumber, type MergeDeps } from "./leadMerge";
import { mergePr, refreshPrs, type PullRequest } from "./prs";
import { getState } from "./store";
import type { Worktree } from "./types";

/** The project's worktrees the app has PR `number` on the branch of. */
function worktreesOn(projectId: string, number: number): { wt: Worktree; pr: PullRequest }[] {
  const s = getState();
  return Object.values(s.worktrees).flatMap((wt) => {
    const p = wt.project_id === projectId ? s.prs[wt.id] : undefined;
    return p?.kind === "found" && p.pr.number === number ? [{ wt, pr: p.pr }] : [];
  });
}

/** The project's GitHub, through its main checkout. */
function github(projectId: string): Omit<MergeDeps, "may"> {
  const main = Object.values(getState().worktrees).find((w) => w.project_id === projectId && w.is_main);
  if (!main) throw new Error("the project has no main checkout to ask GitHub from");
  const ask = <T>(cmd: string, args: Record<string, unknown>) =>
    invoke<T>(cmd, { path: main.path, ...args }).catch((e) => {
      const said = e instanceof Error ? e.message : String(e);
      throw new Error(/not available on the web yet/.test(said) ? "the project's machine runs an older Observatory that can't check PRs on GitHub; tell the user to update it there" : said);
    });
  return {
    look: async (number) => foldRepoPr(await ask<unknown>("gh_repo_pr", { number })),
    merge: (number, head) => ask("gh_repo_pr_merge", { number, head }),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

/** Merge the project's PR `number` if GitHub has it ready now; throws with
 *  the reason when it isn't. `may` is asked right before the merge: why the
 *  lead may not any more, or null. */
export async function mergeForLead(projectId: string, number: number, may: () => Promise<string | null> = async () => null): Promise<{ held: boolean }> {
  if (isPreview()) {
    const [on] = worktreesOn(projectId, number);
    if (!on) throw new Error(`no open PR #${number} in this project`);
    await mergePr(on.wt, on.pr);
    return { held: false };
  }
  try {
    return await mergeByNumber(number, { ...github(projectId), may });
  } finally {
    // What the sidebar shows of it catches up, merged or not.
    void refreshPrs(worktreesOn(projectId, number).map((o) => o.wt.id));
  }
}

/** Why you can't be asked to merge the project's PR `number`, or null. */
export async function askableForLead(projectId: string, number: number): Promise<string | null> {
  if (isPreview()) return worktreesOn(projectId, number).length ? null : `no open PR #${number} in this project`;
  return askRefusal(await github(projectId).look(number), number);
}

/** Your Yes to a lead's ASK merge. A PR on a worktree here merges as its
 *  Merge button does, whatever its checks say, at the commit you could see;
 *  any other has to be ready on GitHub, as for the lead's own MERGE. Either
 *  way it's the project's own repo's: in a fork's checkout, a worktree's PR
 *  can be the parent's, with the same number. */
export async function mergeAsked(projectId: string, number: number): Promise<void> {
  if (isPreview()) return void (await mergeForLead(projectId, number));
  const gh = github(projectId);
  const pr = await gh.look(number);
  const why = askRefusal(pr, number);
  if (why || !pr) throw new Error(why ?? "it's gone");
  const on = worktreesOn(projectId, number).find((o) => o.pr.url.toLowerCase() === pr.url.toLowerCase());
  if (!on) return void (await mergeForLead(projectId, number));
  await gh.merge(number, on.pr.headOid);
  void refreshPrs([on.wt.id]);
}
