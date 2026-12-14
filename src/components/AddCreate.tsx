// Add a project › Create new project and Import repositories (S88). Create:
// a name, the folder it goes in shown as you type, then a folder with git
// init and an empty first commit, added and opened. Import: the repos found
// in a browsed folder, ticked, added one by one or into a sidebar folder.
import { useEffect, useMemo, useRef, useState } from "react";
import { addAndOpen, createProjectOn, importRepos, isFreeOn, projectAt, type RepoScan } from "../nebula/addProjectOps";
import { baseName, joinPath, nameProblem, relativeTo, tildify } from "../nebula/addSource";
import { flash } from "../nebula/store";
import { AddFoot, useParent } from "./AddClone";
import type { ViewProps } from "./AddProjectDialog";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function CreateView(p: ViewProps) {
  const [name, setName] = useState("");
  const { parent, change } = useParent(p);
  const [taken, setTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const n = name.trim();
  const problem = n ? nameProblem(n) : null;
  const path = parent ? joinPath(parent, n || "my-project") : null;

  useEffect(() => field.current?.focus(), []);

  // A folder of that name with something in it already: say so as you type.
  useEffect(() => {
    setTaken(false);
    if (!n || problem || !parent) return;
    let live = true;
    const t = setTimeout(() => void isFreeOn(p.machine, joinPath(parent, n)).then((free) => live && setTaken(!free), () => {}), 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [n, problem, parent, p.machine]);

  async function create() {
    if (!n || problem || taken || !parent || busy) return;
    setBusy(true);
    p.setBusy(true);
    setError(null);
    try {
      const made = await createProjectOn(p.machine, parent, n);
      await addAndOpen(p.machine, made, "create", p.level);
      p.setBusy(false);
      p.onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
      p.setBusy(false);
      field.current?.focus();
    }
  }

  const why = problem ?? (taken && path ? `${tildify(path, p.place.home)} already exists and isn't empty.` : null);
  return (
    <form
      className="add-form"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <div className="field">
        <label htmlFor="add-create-name">Name</label>
        <input
          ref={field}
          id="add-create-name"
          value={name}
          disabled={busy}
          placeholder="my-project"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
      </div>
      <div className="add-where">
        <span className="add-where-text">
          <span>Git repository in {parent ? <code className="add-path">{tildify(parent, p.place.home)}</code> : "…"}</span>
          <code className={`add-path add-where-path${n ? "" : " is-placeholder"}`} aria-live="polite">
            {path ? tildify(path, p.place.home) : ""}
          </code>
        </span>
        <button type="button" className="btn btn-sm" onClick={() => void change()} disabled={busy}>
          Change…
        </button>
      </div>
      <p className="dialog-note">It starts with an empty first commit, so tasks can branch from it at once.</p>
      {p.pick(busy)}
      {why && <p className="dialog-error">{why}</p>}
      {error && <p className="dialog-error">{error}</p>}
      <AddFoot onBack={p.onBack} onClose={p.onClose} busy={busy} hint={busy ? "Creating…" : <><kbd>↵</kbd> to create</>}>
        <button type="submit" className="btn btn-primary" disabled={!n || !!why || !parent || busy}>
          {busy ? "Creating…" : "Create"}
        </button>
      </AddFoot>
    </form>
  );
}

export function ImportView(p: ViewProps & { scan: RepoScan }) {
  const rows = useMemo(
    () => p.scan.repos.map((path) => ({ path, rel: relativeTo(p.scan.root, path), known: projectAt(p.machine, path) })),
    [p.scan, p.machine],
  );
  const [ticked, setTicked] = useState(() => new Set(rows.filter((r) => !r.known).map((r) => r.path)));
  const [folder, setFolder] = useState(baseName(p.scan.root));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  async function run(asFolder: boolean) {
    const picked = rows.filter((r) => ticked.has(r.path)).map((r) => r.path);
    if (!picked.length || busy || (asFolder && !folder.trim())) return;
    setBusy(true);
    p.setBusy(true);
    setError(null);
    try {
      const { added, failed } = await importRepos(p.machine, picked, asFolder ? folder.trim() : null, p.level);
      p.setBusy(false);
      if (!added) throw new Error(failed.join("\n"));
      if (failed.length) flash(`Couldn't add ${failed.length === 1 ? failed[0] : `${failed.length}: ${failed[0]}…`}`, 6000);
      p.onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
      p.setBusy(false);
    }
  }

  const count = rows.length;
  return (
    <form
      className="add-form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(true);
      }}
    >
      <p className="dialog-body">
        Found {count} {count === 1 ? "repository" : "repositories"} in <code className="add-path">{tildify(p.scan.root, p.place.home)}</code>
        {p.scan.capped && `, the first ${count} shown`}.
      </p>
      <ul className="add-repos" aria-label="Repositories">
        {rows.map((r, i) => (
          <li key={r.path}>
            <label className={r.known ? "is-known" : ""}>
              <input
                ref={i === 0 ? first : undefined}
                type="checkbox"
                checked={ticked.has(r.path)}
                disabled={!!r.known || busy}
                onChange={(e) =>
                  setTicked((t) => {
                    const next = new Set(t);
                    if (e.target.checked) next.add(r.path);
                    else next.delete(r.path);
                    return next;
                  })
                }
              />
              <span className="add-repo-name">{r.rel}</span>
              {r.known && <span className="add-repo-note">already a project</span>}
            </label>
          </li>
        ))}
      </ul>
      <div className="field add-folder-field">
        <label htmlFor="add-import-folder">Put them in a folder?</label>
        <input id="add-import-folder" value={folder} disabled={busy} spellCheck={false} autoComplete="off" placeholder="Folder name" onChange={(e) => setFolder(e.target.value)} />
      </div>
      {p.pick(busy)}
      {error && <p className="dialog-error">{error}</p>}
      <AddFoot onBack={p.onBack} onClose={p.onClose} busy={busy} hint={busy ? "Adding…" : null}>
        <button type="button" className="btn" disabled={!ticked.size || busy} onClick={() => void run(false)}>
          Import separately
        </button>
        <button type="submit" className="btn btn-primary" disabled={!ticked.size || !folder.trim() || busy}>
          Import as folder
        </button>
      </AddFoot>
    </form>
  );
}
