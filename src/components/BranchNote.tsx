// A short note on a branch (S94): set from a thread's row menu, its branch's
// menu or its top band's …, shown as one muted line under the branch and on
// its threads' hover cards. Kept in the desktop prefs (branchNotes.ts).
import { treeName } from "../nebula/copies";
import { useEffect, useRef, useState } from "react";
import { useAppState } from "../nebula/store";
import { noteOf, NOTE_MAX } from "../nebula/branchNotes";
import { setBranchNote } from "../nebula/organize";
import type { Worktree } from "../nebula/types";
import { Scrim } from "./Scrim";
import { useEscape } from "./Dialogs";
import "./branchNote.css";

/** The note on the checkout at `path`, kept up to date. */
export function useBranchNote(path: string | undefined): string | undefined {
  return noteOf(useAppState().prefs, path);
}

/** The menu item's label: says whether there's a note to edit. */
export { noteLabel } from "../nebula/branchNotes";

/** The note's line under a branch's header; a click edits it. Nothing when
 *  there's no note. */
export function BranchNoteLine({ worktree }: { worktree: Worktree }) {
  const note = useBranchNote(worktree.path);
  const [editing, setEditing] = useState(false);
  if (!note) return null;
  return (
    <>
      <button className="branch-note" onClick={() => setEditing(true)} title={`${note}\n\nA note on ${treeName(worktree)}. Click to edit it.`}>
        <span className="branch-note-text" dir="auto">{note}</span>
      </button>
      {editing && <NoteDialog worktree={worktree} onClose={() => setEditing(false)} />}
    </>
  );
}

/** Write, change or clear a branch's note. */
export function NoteDialog({ worktree, onClose }: { worktree: Worktree; onClose: () => void }) {
  const had = useBranchNote(worktree.path) ?? "";
  const [text, setText] = useState(had);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEscape(onClose, busy);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const save = async (value: string) => {
    setBusy(true);
    // A failed write says so in the notice line (organize.ts).
    if (await setBranchNote(worktree.path, value)) onClose();
    else setBusy(false);
  };
  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="dialog dialog-narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-dialog-title"
        onSubmit={(e) => {
          e.preventDefault();
          void save(text);
        }}
      >
        <h2 id="note-dialog-title">Note on {treeName(worktree)}</h2>
        <textarea
          ref={field}
          className="task-box"
          rows={3}
          maxLength={NOTE_MAX}
          value={text}
          placeholder="blocked on the API key; next: migrations"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void save(text);
            }
          }}
          aria-label="Note"
        />
        <p className="dialog-note">Shows under the branch and when you hover its threads, so you know where it stands when you come back.</p>
        <footer className="dialog-foot">
          <span className="hint">
            <kbd>↵</kbd> to save
          </span>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {had && (
            <button type="button" className="btn" onClick={() => void save("")} disabled={busy}>
              Clear note
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || (!text.trim() && !had)}>
            Save
          </button>
        </footer>
      </form>
    </Scrim>
  );
}
