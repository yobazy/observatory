// Why a task couldn't start, in words that say what to do about it. Git's own
// answer is kept for anything not known here.

/** Git's words when a repo has no commits: nebula asks for a new branch, and
 *  there is nothing to cut one from. */
const NO_COMMITS = /inferring '--orphan'/i;

/** A failed start's reason in plain words, or as it came. Safe to give one
 *  that's been through already: a saved task's note may be either. */
export function startError(note: string): string {
  if (NO_COMMITS.test(note)) return "This project has no commits yet, so there's nothing to start a branch from. Make a first commit in it, then retry.";
  return note;
}
