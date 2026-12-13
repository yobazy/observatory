// A project's shared files as its card keeps them (cards.ts sharedFiles):
// paths git doesn't carry, such as .env or node_modules, each copied or
// linked into a new worktree from the main checkout (sharedFiles.ts,
// shared_files.rs). Kept free of the app so its tests run under plain Node.

/** Copy: the worktree's own copy (copy-on-write where the disk allows).
 *  Link: a symlink to the main checkout's. */
export type SharedMode = "copy" | "link";

export interface SharedFile {
  path: string;
  mode: SharedMode;
}

/** What placing them in a worktree did: a line per path, as in the setup log. */
export interface SharedRun {
  lines: string[];
  problems: number;
}

/** The card's list, without anything malformed a hand-edited store could hold. */
export function sharedFilesOf(card: { sharedFiles?: unknown } | null | undefined): SharedFile[] {
  const list = card?.sharedFiles;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (f): f is SharedFile => !!f && typeof f.path === "string" && f.path.trim() !== "" && (f.mode === "copy" || f.mode === "link"),
  );
}

/** A folder of packages is linked, so one install serves every worktree; the
 *  rest is copied, so a worktree's edit stays its own. */
export const defaultMode = (path: string): SharedMode => (/(^|\/)node_modules$/.test(path) ? "link" : "copy");

/** The list with `path` added at the end; unchanged when it's there already. */
export function withShared(list: SharedFile[], path: string, mode: SharedMode = defaultMode(path)): SharedFile[] {
  return list.some((f) => f.path === path) ? list : [...list, { path, mode }];
}

export const withMode = (list: SharedFile[], path: string, mode: SharedMode): SharedFile[] =>
  list.map((f) => (f.path === path ? { ...f, mode } : f));

export const withoutShared = (list: SharedFile[], path: string): SharedFile[] => list.filter((f) => f.path !== path);

/** Suggestions not on the list yet. */
export const newSuggestions = (suggested: SharedFile[], list: SharedFile[]): SharedFile[] =>
  suggested.filter((s) => !list.some((f) => f.path === s.path));

/** The notice when some couldn't be placed; null when all went (or were
 *  skipped or kept, which the log says). */
export function sharedNotice(branch: string, run: SharedRun): string | null {
  if (run.problems === 0) return null;
  const bad = run.lines.filter((l) => /^(refused|couldn't)\b/.test(l));
  return `Shared files in ${branch}: ${bad.join("; ")}`;
}
