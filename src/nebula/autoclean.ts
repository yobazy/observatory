// Whether a checkout holds what its PR merged, by what the app sees, for
// what it says of a branch. What may be removed is each machine's to decide
// (S160, src-tauri autoclean/).

/** Whether `head` is what the PR merged: its own commit, or that commit
 *  rebased with nothing added. */
export function holdsPrWork(pr: { headOid: string; rebasedHead?: string }, head: string | null | undefined): boolean {
  return !!head && (head === pr.headOid || head === pr.rebasedHead);
}
