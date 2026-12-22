// A short note on a branch ("blocked on the API key; next: migrations"),
// kept in the desktop prefs by worktree path, the way Orca keeps a
// worktree's comment. It shows under the branch in the list and on the
// hover card of its threads. Pure, so its tests run under Node.

export interface NotePrefs {
  /** Notes on branches, by worktree path (S94). */
  worktreeNotes?: Record<string, string>;
}

/** Longer than this, a note is clipped: it's a line to pick work back up
 *  by, not a document. */
export const NOTE_MAX = 500;

/** The note on the checkout at `path`, if it has one. Other views (the
 *  Stages board) read it from here. */
export function noteOf(prefs: NotePrefs, path: string | undefined): string | undefined {
  return path ? prefs.worktreeNotes?.[path] || undefined : undefined;
}

/** `prefs` with the note on `path` set to `text`, trimmed and clipped; an
 *  empty one takes the note away. Everything else is left as it was. */
export function withNote<P extends NotePrefs>(prefs: P, path: string, text: string): P {
  const note = text.trim().slice(0, NOTE_MAX).trim();
  const worktreeNotes = { ...prefs.worktreeNotes };
  if (note) worktreeNotes[path] = note;
  else delete worktreeNotes[path];
  return { ...prefs, worktreeNotes };
}

/** The notes whose checkout is still there (`paths`): one on a deleted
 *  worktree goes with it. */
export function liveNotes(notes: Record<string, string> | undefined, paths: Set<string>): Record<string, string> | undefined {
  return notes && Object.fromEntries(Object.entries(notes).filter(([p]) => paths.has(p)));
}

/** The menu item that opens a branch's note, in every menu that has one. */
export const noteLabel = (note: string | undefined) => (note ? "Edit branch note…" : "Branch note…");
