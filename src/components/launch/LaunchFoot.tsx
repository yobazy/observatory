// New task's foot (LaunchDialog.tsx): what a Start is doing or what it's
// waiting on, at the left; Cancel, the ways to keep the task for later, and
// Start with its shortcut, at the right.
import { startWords } from "../../nebula/runLine";

export function LaunchFoot(p: {
  busy: boolean;
  /** What's happening now, or why Start can't be pressed. */
  note: string;
  onCancel: () => void;
  /** Quick capture: keep it as an idea, under `ideaFor` or in Unsorted. */
  onSaveIdea?: () => void;
  ideaFor: string | null;
  projectName: string;
  hasTask: boolean;
  /** No room on its machine: it can wait in Dispatch's line. */
  onWait?: () => void;
  onStart: () => void;
  /** Why Start is off, for its tooltip; null when it isn't. */
  blocked: string | null;
  fanning: boolean;
  attempts: number;
}) {
  const off = p.busy || p.blocked !== null;
  return (
    <footer className="dialog-foot">
      <span className="launch-foot-note" role="status">
        {p.note}
      </span>
      <button type="button" className="btn" onClick={p.onCancel} disabled={p.busy}>
        Cancel
      </button>
      {/* Where the idea goes is said on the button: the project above is
          where a task would start, and an idea only goes there if you
          picked it. */}
      {p.onSaveIdea && (
        <button
          type="button"
          className="btn btn-idea"
          onClick={p.onSaveIdea}
          disabled={p.busy || !p.hasTask}
          title={
            p.ideaFor
              ? `Keep it in Ideas, under ${p.projectName}, to start later`
              : "Keep it in Ideas, in Unsorted until you know where it goes. Pick a project above to file it there."
          }
        >
          {p.ideaFor ? `Save as idea for ${p.projectName}` : "Save as idea (Unsorted)"}
        </button>
      )}
      {p.onWait && (
        <button type="button" className="btn btn-primary" onClick={p.onWait} disabled={off} title="Wait in Dispatch's queue and start when there's room (⌘↵)">
          Wait for room
          <kbd aria-hidden>⌘↵</kbd>
        </button>
      )}
      <button
        type={p.onWait ? "button" : "submit"}
        className={p.onWait ? "btn" : "btn btn-primary"}
        onClick={p.onWait ? p.onStart : undefined}
        disabled={off}
        title={p.blocked || (p.onWait ? "Start it now, past the cap" : undefined)}
      >
        {p.busy ? "Starting…" : p.onWait ? "Start anyway" : startWords(p.fanning, p.attempts)}
        {!p.busy && !p.onWait && <kbd aria-hidden>⌘↵</kbd>}
      </button>
    </footer>
  );
}
