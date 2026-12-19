// Branch names the app makes up for new worktrees. Pure, so Dispatch's
// launcher can be tested without the app.

/** A branch name from the task's first words: "Fix login redirect" → fix-login-redirect. */
export function suggestBranch(task: string): string {
  return task
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join("-");
}

/** `name`, or `name-2`, `name-3`… — the first one not taken. */
export function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name}-${n}`)) return `${name}-${n}`;
}

/** Whether nebula lists the checkout as on no branch: it names one
 *  "detached @ <sha>" (or "(detached)"), as a moment task's worktree is once
 *  its PR merged and its thread left it on the merge commit. */
export function isDetached(wt: { branch: string }): boolean {
  return wt.branch === "(detached)" || wt.branch.startsWith("detached @ ");
}

/** The one-word name a worktree goes by: its branch, or its folder's name
 *  when it's on no branch, since "detached @ 2f082e8" has a space and names
 *  no branch to act on. */
export function worktreeName(wt: { branch: string; path: string }): string {
  if (!isDetached(wt)) return wt.branch;
  return wt.path.replace(/\/+$/, "").split("/").pop() || wt.branch;
}
