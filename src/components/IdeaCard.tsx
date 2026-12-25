import { useRef, useState, type KeyboardEvent } from "react";
import { useKept } from "./useKept";
import { byName } from "../nebula/byName";
import { parseTags } from "../nebula/folders";
import { dueLabel, due, isOpen, PRIORITIES, PRIORITY_LABEL, type Idea, type Priority } from "../nebula/ideaList";
import { setDone, updateIdea } from "../nebula/ideas";
import type { Score } from "../nebula/rice";
import { ScoreChip } from "./RiceFields";
import { relativeTime } from "../nebula/status";
import { flash, getState, setState } from "../nebula/store";
import { isParked } from "../nebula/park";
import { resumeIdea } from "../nebula/parkRunner";

/** One idea as a card on the wall: its words first and large, its
 *  project's color along the top, its priority as a mark in the corner.
 *  What it hasn't been given yet, and the buttons, wait for the pointer. */
export function IdeaCard({
  idea,
  today,
  projects,
  hue,
  score,
  selected,
  onSelect,
  onStart,
  onDone,
  onFresh,
  onDelete,
  source,
  startedName,
}: {
  idea: Idea;
  today: string;
  projects: { id: string; name: string; repo_path: string }[];
  /** Its project's hue, or null for Unsorted. */
  hue: number | null;
  /** Its RICE score, when it's scored (the Matrix). */
  score: Score | null;
  selected: boolean;
  onSelect: () => void;
  /** Start it, with the words it has now. */
  onStart: (idea: Idea) => void;
  onDone: () => void;
  /** A parked thread's: a new task from its brief. */
  onFresh: () => void;
  onDelete: () => void;
  source: string | null;
  startedName: string | undefined;
}) {
  // The words and tags half changed, kept by idea until Save or Cancel:
  // moving it to another project, or leaving the page, remakes the card.
  const [edited, setEdited] = useKept<{ text: string; tags: string } | null>(`idea.edit.${idea.id}`, null);
  // Opened just now, not found open again: only then does it take the keys.
  const [opening, setOpening] = useState(false);
  const [dating, setDating] = useState(false);
  const when = due(idea, today);
  const open = isOpen(idea);
  // From the idea as it is now, not from an edit you cancelled.
  const edit = () => {
    setEdited({ text: idea.text, tags: (idea.tags ?? []).join(", ") });
    setOpening(true);
  };
  const words = useRef<HTMLButtonElement>(null);
  // Done editing: the keys go to its words, where a press opens it again.
  const shut = () => {
    setEdited(null);
    requestAnimationFrame(() => words.current?.focus());
  };
  /** Closed without saving. What you'd changed can be had back. */
  const drop = () => {
    const was = edited;
    shut();
    if (!was || (was.text === idea.text && was.tags === (idea.tags ?? []).join(", "))) return;
    flash("Put the idea back as it was", 8000, {
      label: "Undo",
      run: () => {
        setOpening(true);
        // Opened again and written in since: those words stay.
        const saved = getState().prefs.ideas?.find((i) => i.id === idea.id) ?? idea;
        setEdited((now) => (now && (now.text !== saved.text || now.tags !== (saved.tags ?? []).join(", ")) ? now : was));
        // The caret goes back in, wherever its card is now: Esc from outside would leave the page.
        requestAnimationFrame(() => {
          const box = document.querySelector<HTMLTextAreaElement>(`.ideas [data-idea="${CSS.escape(idea.id)}"] .idea-edit textarea`);
          box?.focus();
          box?.setSelectionRange(box.value.length, box.value.length);
        });
      },
    });
  };
  /** The idea as saved; null when it couldn't be: what you wrote is still there to save again. */
  const save = async (): Promise<Idea | null> => {
    if (!edited) return idea;
    const next = { text: edited.text.trim() || idea.text, tags: parseTags(edited.tags) };
    return (await updateIdea(idea.id, next)) ? { ...idea, ...next } : null;
  };
  const saveAndShut = () => void save().then((ok) => ok && shut());
  const start = () =>
    void save().then((now) => {
      if (!now) return;
      setEdited(null);
      // From its words, so closing the box unstarted comes back to them: the
      // buttons are hidden by then.
      requestAnimationFrame(() => {
        words.current?.focus();
        onStart(now);
      });
    });
  const editKeys = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.metaKey) saveAndShut();
    if (e.key === "Escape") {
      e.stopPropagation();
      drop();
    }
  };

  return (
    <li
      data-idea={idea.id}
      className={`idea idea-card${selected ? " is-selected" : ""}${open ? "" : " is-done"}${idea.priority ? ` is-${idea.priority}` : ""}${hue === null ? "" : " has-color"}${idea.text.length < 60 ? " is-short" : ""}${edited ? " is-editing" : ""}`}
      style={hue === null ? undefined : ({ "--pc": hue } as React.CSSProperties)}
    >
      <div className="idea-card-top">
        {score && <ScoreChip score={score} />}
        <select
          className={`idea-prio${idea.priority ? ` is-${idea.priority}` : ""}`}
          value={idea.priority ?? ""}
          onChange={(e) => void updateIdea(idea.id, { priority: (e.target.value as Priority) || null })}
          aria-label="Priority"
          title="How much it matters"
        >
          <option value="">No priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        <span className="idea-age" title={new Date(idea.createdAt).toLocaleString()}>
          {relativeTime(idea.createdAt)}
        </span>
        <input type="checkbox" checked={selected} onChange={onSelect} aria-label={`Select “${idea.text}”`} title="Select it, to dispatch or mark several at once" />
      </div>

      {idea.question && <p className="idea-question">{idea.question}</p>}
      {edited ? (
        <div className="idea-edit" onKeyDown={editKeys}>
          <textarea
            value={edited.text}
            data-composer
            onChange={(e) => setEdited({ ...edited, text: e.target.value })}
            rows={Math.min(8, Math.max(3, edited.text.split("\n").length))}
            aria-label="Idea"
            autoFocus={opening}
            // At the end of what's there, to write on.
            onFocus={(e) => {
              if (opening) e.target.setSelectionRange(e.target.value.length, e.target.value.length);
              setOpening(false);
            }}
          />
          <input value={edited.tags} onChange={(e) => setEdited({ ...edited, tags: e.target.value })} placeholder="Tags: ui, docs" aria-label="Tags" spellCheck={false} />
          <div className="idea-edit-foot">
            <button className="btn btn-sm btn-primary" onClick={saveAndShut} title="Save the changes (⌘↵)">
              Save
            </button>
            <button className="btn btn-sm" onClick={drop} title="Leave it as it was (Esc)">
              Cancel
            </button>
            <button className="link-btn idea-delete" onClick={onDelete}>
              Delete idea
            </button>
          </div>
        </div>
      ) : (
        <button ref={words} className="idea-text" onClick={edit} title="Edit it: its words and tags">
          {idea.text}
        </button>
      )}

      <div className="idea-meta">
        {idea.deadline || dating ? (
          <label className={`idea-due${when ? ` is-${when}` : ""}`} title="When it should be done by. Clear the date to have none.">
            {idea.deadline && open && <span>{dueLabel(idea.deadline, today)}</span>}
            <input
              type="date"
              value={idea.deadline ?? ""}
              autoFocus={dating && !idea.deadline}
              onChange={(e) => void updateIdea(idea.id, { deadline: e.target.value || null })}
              onBlur={() => setDating(false)}
              aria-label="Deadline"
            />
          </label>
        ) : null}
        {(idea.tags ?? []).map((t) => (
          <span key={t} className="idea-tag">
            #{t}
          </span>
        ))}
        {source && <span className="idea-source">{source}</span>}
        {!open && (
          <span className="idea-source">
            {idea.startedAs === "dispatch" ? "sent to Dispatch" : idea.startedAs ? `started as ${startedName ?? "a task"}` : "done"}
          </span>
        )}
      </div>

      <div className="idea-actions">
        {open && !idea.deadline && !dating && (
          <button className="link-btn idea-add-due" onClick={() => setDating(true)} title="Give it a date to be done by">
            Deadline
          </button>
        )}
        <select
          className="idea-project"
          value={idea.project ?? ""}
          onChange={(e) => void updateIdea(idea.id, { project: e.target.value || null })}
          aria-label="Project"
          title="Move it to another project, or Unsorted"
        >
          <option value="">Unsorted</option>
          {byName(projects).map((p) => (
            <option key={p.id} value={p.repo_path}>
              {p.name}
            </option>
          ))}
        </select>
        {open ? (
          <>
            {isParked(idea) ? (
              <>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    void resumeIdea(idea).then((id) => {
                      const a = id ? getState().agents[id] : undefined;
                      if (!a) return;
                      setState((s) => ({
                        view: "sessions",
                        selectedProject: s.worktrees[a.worktree_id]?.project_id ?? s.selectedProject,
                        selectedSession: { Agent: a.id },
                      }));
                    })
                  }
                  title="Bring the thread back as it was: unarchived, with its whole conversation"
                >
                  Resume
                </button>
                <button className="btn btn-sm" onClick={onFresh} title="A new task in its project, starting from the thread's brief">
                  Start fresh
                </button>
              </>
            ) : (
              <button className="btn btn-sm btn-primary" onClick={start} title="Start it as a task: the new-task box opens with it written in">
                Start
              </button>
            )}
            <button className="icon-btn" onClick={onDone} aria-label="Mark done" title="Done, without starting it">
              ✓
            </button>
          </>
        ) : (
          <button className="btn btn-sm" onClick={() => void setDone([idea.id], false)} title="Back to the ideas to start">
            Reopen
          </button>
        )}
      </div>
    </li>
  );
}
