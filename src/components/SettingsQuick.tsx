// Settings › Quick commands: the saved prompts and terminal text ⌘K and the
// Quick buttons send (quickCommands.ts), with add, edit, delete and reorder.
// Every change saves as it's made, like the rest of Settings.
import { useEffect, useRef, useState } from "react";
import { Group, More, Setting, Switch } from "./SettingsKit";
import { byName } from "../nebula/byName";
import { flash, getState, sortedProjects, useAppState } from "../nebula/store";
import {
  finishQuick,
  moveQuick,
  newQuickId,
  quickCommands,
  quickDetail,
  removeQuick,
  upsertQuick,
  type QuickCommand,
} from "../nebula/quickCommands";
import { saveQuick, takePendingAdd } from "../nebula/quickRun";
import "../quick.css";

export function QuickCommandsSettings() {
  const app = useAppState();
  const list = quickCommands(app.prefs);
  const projects = sortedProjects(app);
  // The command open in the editor: one of the list's, or a new one (not in it yet).
  const [editing, setEditing] = useState<QuickCommand | null>(null);
  const isNew = !!editing && !list.some((c) => c.id === editing.id);

  const startAdd = (project?: string) =>
    setEditing({ id: newQuickId(list), name: "", kind: "prompt", text: "", enter: true, project });
  // A menu's "Add a quick command" opens here with one started.
  useEffect(() => {
    const add = takePendingAdd();
    if (add) startAdd(add.project);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const where = (c: QuickCommand) =>
    !c.project ? "Every project" : (projects.find((p) => p.repo_path === c.project)?.name ?? "Project not in list");

  const editor = (c: QuickCommand) => (
    <QuickEditor
      key={c.id}
      cmd={c}
      isNew={isNew}
      projects={projects.map((p) => ({ name: p.name, repo: p.repo_path }))}
      onCancel={() => setEditing(null)}
      onSave={(done) => {
        setEditing(null);
        void saveQuick(upsertQuick(list, done));
      }}
    />
  );

  return (
    <Group>
      <Setting id="quick-commands" stack>
        <div className="setting-text">
          <span className="setting-label">Quick commands</span>
          <span className="setting-hint">
            Prompts and terminal text you send to the thread you&apos;re on, from ⌘K or its Quick button.{" "}
            <More>
              In ⌘K they start “Quick: …”; the button is above the terminal and beside the Read view&apos;s reply box. A prompt sent mid-turn waits for the turn to end. Start one
              with ! to run it as a shell command in a Claude Code thread.
            </More>
          </span>
        </div>
        {list.length === 0 && !editing && <p className="quick-empty">No quick commands yet.</p>}
        {list.length > 0 && (
          <ol className="quick-list" aria-label="Quick commands">
            {list.map((c, i) =>
              editing?.id === c.id ? (
                <li key={c.id}>{editor(editing)}</li>
              ) : (
                <li key={c.id} className="quick-row">
                  <div className="quick-row-text">
                    <span className="quick-row-name">{c.name}</span>
                    <span className="quick-row-meta">
                      <span className="quick-chip">{c.kind === "prompt" ? "Prompt" : c.enter === false ? "Typed" : "Typed, then Enter"}</span>
                      <span className={c.project && where(c) === "Project not in list" ? "quick-missing" : undefined}>{where(c)}</span>
                    </span>
                    <code className="quick-row-body" title={c.text}>
                      {quickDetail({ ...c, kind: "prompt" })}
                    </code>
                  </div>
                  <div className="quick-row-actions">
                    <button className="icon-btn" disabled={i === 0} aria-label={`Move ${c.name} up`} title="Move up" onClick={() => void saveQuick(moveQuick(list, c.id, -1))}>
                      ↑
                    </button>
                    <button
                      className="icon-btn"
                      disabled={i === list.length - 1}
                      aria-label={`Move ${c.name} down`}
                      title="Move down"
                      onClick={() => void saveQuick(moveQuick(list, c.id, 1))}
                    >
                      ↓
                    </button>
                    <button className="btn btn-sm" onClick={() => setEditing(c)}>
                      Edit
                    </button>
                    <button
                      className="btn btn-sm quick-delete"
                      aria-label={`Delete ${c.name}`}
                      onClick={() => {
                        void saveQuick(removeQuick(list, c.id));
                        // Undo puts it back where it was, among whatever the list holds by then.
                        flash(`Deleted “${c.name}”`, 6000, {
                          label: "Undo",
                          run: () => {
                            const now = quickCommands(getState().prefs);
                            if (now.some((x) => x.id === c.id)) return;
                            void saveQuick([...now.slice(0, i), c, ...now.slice(i)]);
                          },
                        });
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ),
            )}
          </ol>
        )}
        {editing && isNew ? (
          editor(editing)
        ) : (
          <div className="setting-inline">
            <button className="btn btn-sm" onClick={() => startAdd()}>
              Add quick command
            </button>
          </div>
        )}
      </Setting>
    </Group>
  );
}

// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): components/terminal-quick-commands/TerminalQuickCommandDialog.tsx
// and components/terminal-quick-commands/TerminalQuickCommandScopeField.tsx
/** One command's fields, in place in the list: its name, what kind it is,
 *  what it sends, Enter or not, and which projects get it. ⌘↵ saves, Esc
 *  puts it back. */
function QuickEditor(p: {
  cmd: QuickCommand;
  isNew: boolean;
  projects: { name: string; repo: string }[];
  onCancel: () => void;
  onSave: (c: QuickCommand) => void;
}) {
  const [draft, setDraft] = useState(p.cmd);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const set = (patch: Partial<QuickCommand>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const save = () => {
    const done = finishQuick(draft);
    if (typeof done === "string") setError(done);
    else p.onSave(done);
  };
  // A project that's gone from the list stays its scope until you pick another.
  const missing = draft.project && !p.projects.some((x) => x.repo === draft.project);
  const id = `quick-${p.cmd.id}`;
  return (
    <div
      className="quick-editor"
      role="group"
      aria-label={p.isNew ? "New quick command" : `Edit ${p.cmd.name}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          save();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          p.onCancel();
        }
      }}
    >
      <div className="quick-field">
        <label htmlFor={`${id}-name`}>Name</label>
        <input
          ref={first}
          id={`${id}-name`}
          className="setting-input"
          value={draft.name}
          placeholder="Named from its first line if left empty"
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
      <div className="quick-field">
        <span className="quick-field-label" id={`${id}-kind`}>
          Sends
        </span>
        <div className="segmented segmented-sm" role="radiogroup" aria-labelledby={`${id}-kind`}>
          {(
            [
              ["prompt", "A prompt to the agent"],
              ["terminal", "Text typed into the terminal"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={draft.kind === k} className={draft.kind === k ? "is-on" : ""} onClick={() => set({ kind: k })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="quick-field quick-field-wide">
        <label htmlFor={`${id}-text`}>{draft.kind === "prompt" ? "Prompt" : "Text"}</label>
        <textarea
          id={`${id}-text`}
          className="setting-input quick-text"
          rows={draft.kind === "prompt" ? 4 : 2}
          value={draft.text}
          spellCheck={draft.kind === "prompt"}
          placeholder={draft.kind === "prompt" ? "Run the tests and fix what fails. Or ! npm test to run it as a command." : "npm test"}
          onChange={(e) => set({ text: e.target.value })}
        />
      </div>
      {draft.kind === "terminal" && (
        <div className="quick-field">
          <label htmlFor={`${id}-enter`}>Press Enter after typing it</label>
          <Switch id={`${id}-enter`} on={draft.enter !== false} onChange={(on) => set({ enter: on })} />
        </div>
      )}
      <div className="quick-field">
        <label htmlFor={`${id}-where`}>For</label>
        <select
          id={`${id}-where`}
          className="setting-input"
          value={draft.project ?? ""}
          onChange={(e) => set({ project: e.target.value || undefined })}
        >
          <option value="">Every project</option>
          {missing && <option value={draft.project}>Project not in list</option>}
          {byName(p.projects).map((x) => (
            <option key={x.repo} value={x.repo}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
      <div className="quick-editor-foot">
        <button className="btn btn-sm" onClick={p.onCancel}>
          Cancel
        </button>
        <button className="btn btn-sm btn-primary" onClick={save} title="Save (⌘↵)">
          {p.isNew ? "Add" : "Save"}
        </button>
      </div>
    </div>
  );
}
