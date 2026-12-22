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

/** Words that say nothing in a branch's name. */
const FILLER = new Set(
  "a an the to of for in on at by as and or but with when if that this these those it its is are be so please can could should would will you we i me my our your has have had into from then also just".split(
    " ",
  ),
);
const BRANCH_WORDS = 4;
const BRANCH_MAX = 40;
/** How far into a task its name is looked for. */
const BRANCH_READS = 400;

/** The branch New task offers for a task: its first telling words ("Fix the
 *  login redirect loop when…" → fix-login-redirect-loop), short enough to
 *  read in a list, and not one of `taken`. A task with nothing to name it by
 *  (empty, an agent started idle) is named for when it started,
 *  task-1221-0930, so Start never stops to ask for a name; without `now`
 *  it's "". */
export function taskBranch(task: string, taken: Iterable<string> = [], now?: Date): string {
  const words = task
    // Its opening words name it, however long the rest runs.
    .slice(0, BRANCH_READS)
    // A link or a dropped file's path (quoted when it has a space) isn't
    // what the task is about. "CI/CD" and "and/or" are words, not paths.
    .replace(/(^|\s)(['"])(?:[~.]|[A-Za-z]:)?[\\/][^'"\n]*\2(?=\s|$)/g, " ")
    .replace(/(^|\s)(?:[a-z][a-z0-9+.-]*:\/\/|(?:[~.]|[A-Za-z]:)?[\\/]|[^\s\\/]+[\\/][^\s\\/]+[\\/.])\S*/gi, " ")
    // é → e, rather than a word cut in two at each accent.
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // don't → dont
    .replace(/([a-z])['’]([a-z])/g, "$1$2")
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter(Boolean);
  const telling = words.filter((w) => !FILLER.has(w));
  let name = "";
  for (const w of (telling.length ? telling : words).slice(0, BRANCH_WORDS)) {
    const longer = name ? `${name}-${w}` : w.slice(0, BRANCH_MAX);
    if (longer.length > BRANCH_MAX) break;
    name = longer;
  }
  if (!name && now) {
    const two = (n: number) => String(n).padStart(2, "0");
    name = `task-${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  }
  return name ? freeName(name, new Set(taken)) : "";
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
