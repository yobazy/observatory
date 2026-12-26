// New task's "More options" (LaunchDialog.tsx), after Orca's Advanced
// section: a name for the thread in place of the one it gives itself, a note
// on its branch (BranchNote.tsx), skipping the project's setup script, and
// keeping the dialog open to start another. It starts open when one of them is set.
import { treeName } from "../nebula/copies";
import type { Worktree } from "../nebula/types";
import { useState } from "react";
import { NOTE_MAX } from "../nebula/branchNotes";
import { setState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { Fold } from "./Fold";

export interface Extras {
  name: string;
  note: string;
  another: boolean;
  skipSetup: boolean;
}

export const NO_EXTRAS: Extras = { name: "", note: "", another: false, skipSetup: false };

export function TaskMore({
  extras,
  onChange,
  noteFor,
  setup,
}: {
  extras: Extras;
  onChange: (e: Extras) => void;
  /** The branch or checkout the note goes on, when it's known. */
  noteFor: string | Worktree | null;
  /** The project has a setup script, and a new worktree is being made. */
  setup: boolean;
}) {
  const [shown, setShown] = useState(() => !!(extras.name || extras.note || extras.another || extras.skipSetup));
  return (
    <div className="task-more">
      <button type="button" className="link-btn" aria-expanded={shown} onClick={() => setShown(!shown)}>
        {shown ? "Fewer options" : "More options"}
      </button>
      <Fold open={shown}>
        <div className="field">
          <label htmlFor="launch-name">Name</label>
          <input
            id="launch-name"
            value={extras.name}
            onChange={(e) => onChange({ ...extras, name: e.target.value })}
            placeholder="Named from the task"
            maxLength={80}
            spellCheck={false}
          />
        </div>
        <div className="field">
          <label htmlFor="launch-note">Note</label>
          <input
            id="launch-note"
            value={extras.note}
            onChange={(e) => onChange({ ...extras, note: e.target.value.slice(0, NOTE_MAX) })}
            placeholder={noteFor ? `A note on ${typeof noteFor === "string" ? noteFor : treeName(noteFor)}` : "A note on its branch"}
            title="Shown under the branch in the sidebar, as its own note is"
          />
        </div>
        {setup && (
          <label className="field-check" title="The project's setup script runs in a new worktree while the thread starts. Skip it this once.">
            <input type="checkbox" checked={extras.skipSetup} onChange={(e) => onChange({ ...extras, skipSetup: e.target.checked })} />
            Skip the setup script
          </label>
        )}
        <label className="field-check" title="Starts this one and leaves New task open, cleared, for the next">
          <input type="checkbox" checked={extras.another} onChange={(e) => onChange({ ...extras, another: e.target.checked })} />
          Start another after this one
        </label>
      </Fold>
    </div>
  );
}

/** A thread already on the linked issue: open it rather than start a second
 *  (Orca jumps to the one being made). */
export function AlreadyOn({ agent, onOpen }: { agent: Agent; onOpen: () => void }) {
  return (
    <p className="dialog-note" role="status">
      {agent.name} is already on this.{" "}
      <button
        type="button"
        className="link-btn"
        onClick={() => {
          setState({ selectedSession: { Agent: agent.id } });
          onOpen();
        }}
      >
        Open it
      </button>{" "}
      or start another below.
    </p>
  );
}

/** Quick capture's ways out: paste a list into Dispatch, or keep it as an idea. */
export function CaptureLinks({
  task,
  busy,
  onDispatch,
  onSaveIdea,
}: {
  task: string;
  busy: boolean;
  onDispatch?: (text: string) => void;
  /** Given only once a project is picked. */
  onSaveIdea?: (text: string, projectId: string | null) => void;
}) {
  if (!onDispatch && !onSaveIdea) return null;
  return (
    <p className="dialog-note">
      {onDispatch && (
        <>
          A list of things to do?{" "}
          <button type="button" className="link-btn" onClick={() => onDispatch(task)} disabled={busy}>
            Paste it into Dispatch
          </button>
          {onSaveIdea ? ". " : ""}
        </>
      )}
      {onSaveIdea && (
        <>
          Not sure where it goes?{" "}
          <button
            type="button"
            className="link-btn"
            onClick={() => onSaveIdea(task, null)}
            disabled={busy || !task.trim()}
            title="Keep it in Ideas without a project, until you know where it goes"
          >
            Save it as an idea in Unsorted
          </button>
        </>
      )}
    </p>
  );
}
