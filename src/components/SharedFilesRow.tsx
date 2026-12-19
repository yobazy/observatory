// A project's Shared files row (ProjectPage.tsx): the paths each new
// worktree gets from the main checkout, each copied or linked, and Suggest,
// which offers the main checkout's ignored .env files and node_modules.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// components/settings/repository/worktrees/WorktreeSymlinksSection.tsx
import { useState } from "react";
import type { ProjectCard } from "../nebula/cards";
import { checkSharedPath, suggestSharedFiles } from "../nebula/sharedFiles";
import { newSuggestions, sharedFilesOf, withMode, withShared, withoutShared, type SharedFile, type SharedMode } from "../nebula/sharedFileList";
import { More, Setting } from "./SettingsKit";

const MODES: { id: SharedMode; label: string; title: string }[] = [
  { id: "copy", label: "Copy", title: "The worktree gets its own copy" },
  { id: "link", label: "Link", title: "The worktree links to the main checkout's" },
];

export function SharedFilesRow({ card, root, patch }: { card: ProjectCard; root: string; patch: (p: Partial<ProjectCard>) => void }) {
  const list = sharedFilesOf(card);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<SharedFile[] | null>(null);
  const save = (next: SharedFile[]) => patch({ sharedFiles: next.length ? next : undefined });

  const add = async (raw: string, mode?: SharedMode) => {
    try {
      const path = await checkSharedPath(raw);
      save(withShared(list, path, mode));
      setText("");
      setError(null);
    } catch (e) {
      setError(`Not added: ${e}.`);
    }
  };
  const suggest = async () => {
    try {
      setSuggested(await suggestSharedFiles(root));
      setError(null);
    } catch (e) {
      setError(`Couldn't read the main checkout: ${e}`);
    }
  };
  const offers = suggested ? newSuggestions(suggested, list) : null;

  return (
    <Setting id="project-shared-files" stack>
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-shared-add">
          Shared files
        </label>
        <span className="setting-hint">
          Files git doesn't carry, such as .env, that each new worktree gets from the main checkout.{" "}
          <More>
            Copy gives it its own (a copy-on-write
            clone where the disk allows); Link points at the main checkout's, so one node_modules serves them all. A missing one is skipped and one the
            worktree has is kept: .observatory/setup.log says which.
          </More>
        </span>
      </div>
      {list.length > 0 && (
        <ul className="shared-files">
          {list.map((f) => (
            <li key={f.path}>
              <code>{f.path}</code>
              <span className="segmented segmented-sm" role="radiogroup" aria-label={`How ${f.path} gets there`}>
                {MODES.map((m) => (
                  <button
                    type="button"
                    key={m.id}
                    role="radio"
                    aria-checked={f.mode === m.id}
                    className={f.mode === m.id ? "is-on" : ""}
                    title={m.title}
                    onClick={() => save(withMode(list, f.path, m.id))}
                  >
                    {m.label}
                  </button>
                ))}
              </span>
              <button type="button" className="btn btn-sm" aria-label={`Remove ${f.path}`} onClick={() => save(withoutShared(list, f.path))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="project-inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void add(text);
        }}
      >
        <input
          id="proj-shared-add"
          className="setting-input shared-files-input"
          value={text}
          placeholder="A path in the repo: .env"
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
        />
        <button type="submit" className="btn btn-sm" disabled={!text.trim()}>
          Add
        </button>
        <button type="button" className="btn btn-sm" onClick={() => void suggest()}>
          Suggest
        </button>
      </form>
      {error && <span className="setting-hint shared-files-error is-shown">{error}</span>}
      {suggested && offers && (
        <span className="project-inline">
          {offers.length ? (
            offers.map((s) => (
              <button type="button" key={s.path} className="btn btn-sm" onClick={() => void add(s.path, s.mode)}>
                + {s.path} · {s.mode === "link" ? "Link" : "Copy"}
              </button>
            ))
          ) : (
            <span className="setting-hint is-shown">
              {suggested.length ? "All suggested ones are on the list." : "Nothing to suggest: the main checkout has no ignored .env files or node_modules."}
            </span>
          )}
        </span>
      )}
    </Setting>
  );
}
