// Add a project › Clone from URL (S88): a git URL, the folder it goes in
// with a live "Clones into …" line, a folder name of its own when the repo's
// is taken, then git's progress as a bar with Cancel, and the project added
// and opened.
import { useEffect, useMemo, useRef, useState } from "react";
import { addAndOpen, cancelClone, isFreeOn, pickFolderOn, pollClone, startClone } from "../nebula/addProjectOps";
import { cloneSource, freeFolderName, joinPath, nameProblem, progressLine, tildify } from "../nebula/addSource";
import type { ViewProps } from "./AddProjectDialog";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A view's parent folder: the projects folder until Change… picks another. */
export function useParent(p: ViewProps) {
  const [picked, setPicked] = useState<string | null>(null);
  // Another machine has its own folders.
  useEffect(() => setPicked(null), [p.machine]);
  const parent = picked ?? p.place.folder;
  const change = async () => {
    const dir = await pickFolderOn(p.machine, parent ?? undefined, "Choose the parent folder");
    if (dir) setPicked(dir);
  };
  return { parent, change };
}

/** "Parent folder  ~/Programming  Change…" */
export function ParentRow({ label, parent, home, onChange, disabled }: { label: string; parent: string | null; home: string | null; onChange: () => void; disabled?: boolean }) {
  return (
    <div className="field add-parent">
      <span className="field-label">{label}</span>
      <span className="add-parent-row">
        <code className="add-path" title={parent ?? undefined}>
          {parent ? tildify(parent, home) : "…"}
        </code>
        <button type="button" className="btn btn-sm" onClick={onChange} disabled={disabled}>
          Change…
        </button>
      </span>
    </div>
  );
}

/** The footer every way shares: Back (to the start), Cancel and the action. */
export function AddFoot(p: { onBack: (() => void) | null; onClose: () => void; busy: boolean; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <footer className="dialog-foot">
      {p.onBack ? (
        <button type="button" className="btn add-back" onClick={p.onBack} disabled={p.busy}>
          ‹ Back
        </button>
      ) : null}
      <span className="hint">{p.hint}</span>
      <button type="button" className="btn" onClick={p.onClose} disabled={p.busy}>
        Cancel
      </button>
      {p.children}
    </footer>
  );
}

type Running = { id: string; phase: string | null; percent: number | null };

export function CloneView(p: ViewProps) {
  const [url, setUrl] = useState("");
  const { parent, change } = useParent(p);
  // The repo's folder is taken: the name it gets instead, as typed or suggested.
  const [clash, setClash] = useState<{ name: string; taken: string } | null>(null);
  const [running, setRunning] = useState<Running | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const src = useMemo(() => cloneSource(url), [url]);
  const ok = "url" in src ? src : null;

  useEffect(() => field.current?.focus(), []);

  // Is the repo's folder free in the parent? If not, suggest repo-owner, then repo-2…
  useEffect(() => {
    setClash(null);
    if (!ok || !parent) return;
    let live = true;
    const t = setTimeout(async () => {
      const free = (n: string) => isFreeOn(p.machine, joinPath(parent, n)).catch(() => true);
      if (await free(ok.name)) return;
      const name = (await freeFolderName(ok.name, ok.owner, free)) ?? "";
      if (live) setClash({ name, taken: ok.name });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ok?.name, ok?.owner, parent, p.machine]);

  const name = clash ? clash.name.trim() : (ok?.name ?? "");
  const problem = clash ? nameProblem(clash.name) : null;
  const target = parent && name ? tildify(joinPath(parent, name), p.place.home) : null;

  // A running clone stops if the dialog goes.
  const job = useRef<string | null>(null);
  useEffect(() => () => void (job.current && cancelClone(p.machine, job.current).catch(() => {})), [p.machine]);

  async function clone() {
    if (!ok || !parent || !name || problem || running) return;
    setError(null);
    setStopped(false);
    if (clash && !(await isFreeOn(p.machine, joinPath(parent, name)).catch(() => true)))
      return setError(`${name} already exists in this folder and isn't empty. Pick another name.`);
    p.setBusy(true);
    try {
      const id = await startClone(p.machine, ok.url, parent, name);
      job.current = id;
      setRunning({ id, phase: null, percent: null });
      for (;;) {
        await new Promise((r) => setTimeout(r, 300));
        const s = await pollClone(p.machine, id);
        if (!s.done) {
          setRunning({ id, phase: s.phase, percent: s.percent });
          continue;
        }
        job.current = null;
        if (s.error || !s.path) throw new Error(s.error ?? "The clone didn't say where it went.");
        setRunning({ id, phase: "Adding the project", percent: 100 });
        await addAndOpen(p.machine, s.path, "clone", p.level);
        p.setBusy(false);
        return p.onClose();
      }
    } catch (e) {
      job.current = null;
      setRunning(null);
      p.setBusy(false);
      const why = errText(e);
      setError(why === "Clone cancelled." ? null : why);
      setStopped(why === "Clone cancelled.");
      field.current?.focus();
    }
  }

  const busy = !!running;
  return (
    <form
      className="add-form"
      onSubmit={(e) => {
        e.preventDefault();
        void clone();
      }}
    >
      <div className="field">
        <label htmlFor="add-clone-url">Git URL</label>
        <input
          ref={field}
          id="add-clone-url"
          value={url}
          disabled={busy}
          placeholder="https://github.com/owner/repo, or owner/repo"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
        />
      </div>
      <ParentRow label="Parent folder" parent={parent} home={p.place.home} onChange={() => void change()} disabled={busy} />
      {clash && (
        <>
          <div className="field">
            <label htmlFor="add-clone-name">Folder name</label>
            <input
              id="add-clone-name"
              value={clash.name}
              disabled={busy}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setClash({ ...clash, name: e.target.value })}
            />
          </div>
          <p className="dialog-note add-indent">{clash.taken} already exists in this folder, so this clone needs its own folder.</p>
        </>
      )}
      <p className={`add-live${!ok && url.trim() ? " is-bad" : ""}`} aria-live="polite">
        {ok || !url.trim() ? (
          <>
            Clones into <code className="add-path">{target ?? (parent ? tildify(joinPath(parent, "repo"), p.place.home) : "…")}</code>
          </>
        ) : (
          (src as { error: string }).error
        )}
      </p>
      {problem && <p className="dialog-error">{problem}</p>}
      {p.pick(busy)}
      {running && (
        <div className="add-progress" role="status">
          <span className="add-progress-line">{progressLine(running.phase, running.percent)}</span>
          <span className="add-bar">
            <span className={`add-bar-fill${running.percent == null ? " is-waiting" : ""}`} style={{ width: `${running.percent ?? 100}%` }} />
          </span>
        </div>
      )}
      {error && <p className="dialog-error">{error}</p>}
      {stopped && <p className="dialog-note">Clone cancelled. Nothing was left in the folder.</p>}
      {running ? (
        <footer className="dialog-foot">
          <span className="hint">Cloning with git…</span>
          <button type="button" className="btn" onClick={() => void cancelClone(p.machine, running.id).catch(() => {})}>
            Cancel clone
          </button>
        </footer>
      ) : (
        <AddFoot onBack={p.onBack} onClose={p.onClose} busy={busy} hint={<><kbd>↵</kbd> to clone</>}>
          <button type="submit" className="btn btn-primary" disabled={!ok || !parent || !name || !!problem}>
            Clone
          </button>
        </AddFoot>
      )}
    </form>
  );
}
