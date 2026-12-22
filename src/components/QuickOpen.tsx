// ⌘P opens a file in the open thread's checkout by name; ⇧⌘F searches its
// files for text. Both open what's picked in the preview, or with ⌘↵ in the
// code editor (Settings › Sessions). files.rs does the walking and matching.
import { useEffect, useMemo, useRef, useState } from "react";
import { currentRoot, openFile, quickOpen, searchFiles, type Found } from "../nebula/files";
import { byFile, hitSegments, rangeSegments, splitPath, type QuickMatch, type Segment } from "../nebula/fileText";
import { openFileIn } from "./Preview";
import { useAppState } from "../nebula/store";
import { Scrim } from "./Scrim";

export function Marked({ parts }: { parts: Segment[] }) {
  return (
    <>
      {parts.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
    </>
  );
}

/** Close on Esc, and put the keyboard back where it was. */
function useDialogFocus(input: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      if (was?.isConnected && document.activeElement === document.body) was.focus();
    };
  }, [input]);
}

/** Move through a list with ↑/↓, keeping the picked row in view. */
function useListKeys(count: number, list: React.RefObject<HTMLElement | null>, reset: unknown) {
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [reset]);
  useEffect(() => {
    list.current?.querySelector(".is-hover")?.scrollIntoView({ block: "nearest" });
  }, [at, list]);
  const move = (by: number) => setAt((a) => Math.max(0, Math.min(count - 1, a + by)));
  return { at, setAt, move };
}

export function QuickOpen({ onClose }: { onClose: () => void }) {
  const state = useAppState();
  const where = useMemo(() => currentRoot(state), [state.selectedSession, state.selectedProject]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<QuickMatch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const { at, setAt, move } = useListKeys(found.length, list, query);
  useDialogFocus(input);

  useEffect(() => {
    if (!where) return;
    let live = true;
    quickOpen(where.root, query)
      .then((m) => live && (setFound(m), setError(null)))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [query, where?.root]);

  const pick = (m: QuickMatch | undefined, editor: boolean) => {
    if (!m || !where) return;
    onClose();
    if (editor) void openFileIn(`${where.root}/${m.path}`, "editor");
    else void openFile(where.root, m.path, where.agent);
  };

  return (
    <Scrim className="scrim-palette" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette quick-open" role="dialog" aria-modal="true" aria-label="Open a file">
        <input
          ref={input}
          className="palette-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={where ? `Open a file in ${where.name}…` : "Pick a project first"}
          aria-label="File name"
          role="combobox"
          aria-expanded="true"
          aria-controls="quick-open-list"
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") move(1);
            else if (e.key === "ArrowUp") move(-1);
            else if (e.key === "Enter") pick(found[at], e.metaKey);
            else if (e.key === "Escape") onClose();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
        <ul className="palette-list" id="quick-open-list" role="listbox" ref={list}>
          {!where && <li className="palette-empty">Pick a project or a thread, then ⌘P finds its files.</li>}
          {error && <li className="palette-empty">{error}</li>}
          {where && !error && !found.length && <li className="palette-empty">{query ? "No file by that name." : "No files here."}</li>}
          {found.map((m, i) => {
            const { name, dir } = splitPath(m.path);
            const cut = dir ? dir.length + 1 : 0;
            const nameHits = m.hits.filter((h) => h >= cut).map((h) => h - cut);
            const dirHits = m.hits.filter((h) => h < dir.length);
            const head = i === 0 && m.recent && !query ? "Recently opened" : null;
            return (
              <li key={m.path} role="presentation">
                {head && <div className="palette-group">{head}</div>}
                {i > 0 && found[i - 1].recent && !m.recent && !query && <div className="palette-group">Files</div>}
                <div
                  role="option"
                  aria-selected={i === at}
                  className={`palette-item file-item${i === at ? " is-hover" : ""}`}
                  onMouseMove={() => setAt(i)}
                  onClick={(e) => pick(m, e.metaKey)}
                  title={m.path}
                >
                  <span className="palette-label file-name">
                    <Marked parts={hitSegments(name, nameHits)} />
                  </span>
                  <span className="palette-detail file-dir">
                    <Marked parts={hitSegments(dir, dirHits)} />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        <footer className="palette-foot">
          <span>
            <kbd>↵</kbd> preview
          </span>
          <span>
            <kbd>⌘↵</kbd> editor
          </span>
          {where && <span className="palette-foot-where">{where.name}</span>}
        </footer>
      </div>
    </Scrim>
  );
}

export function FindInFiles({ onClose }: { onClose: () => void }) {
  const state = useAppState();
  const where = useMemo(() => currentRoot(state), [state.selectedSession, state.selectedProject]);
  const [query, setQuery] = useState("");
  const [regex, setRegex] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const hits = found?.hits ?? [];
  const { at, setAt, move } = useListKeys(hits.length, list, `${query}|${regex}|${matchCase}`);
  useDialogFocus(input);

  // Search as you type, a moment after the last key.
  useEffect(() => {
    if (!where) return;
    if (!query) {
      setFound(null);
      setError(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      setBusy(true);
      searchFiles(where.root, query, regex, matchCase)
        .then((f) => live && (setFound(f), setError(null)))
        .catch((e) => live && setError(String(e)))
        .finally(() => live && setBusy(false));
    }, 180);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, regex, matchCase, where?.root]);

  const groups = useMemo(() => byFile(hits), [found]);
  const pick = (i: number, editor: boolean) => {
    const h = hits[i];
    if (!h || !where) return;
    onClose();
    if (editor) void openFileIn(`${where.root}/${h.path}`, "editor");
    else void openFile(where.root, h.path, where.agent, h.line);
  };

  let n = -1;
  return (
    <Scrim className="scrim-palette" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette find-files" role="dialog" aria-modal="true" aria-label="Search files">
        <div className="find-files-bar">
          <input
            ref={input}
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={where ? `Search ${where.name}…` : "Pick a project first"}
            aria-label="Search for"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") move(1);
              else if (e.key === "ArrowUp") move(-1);
              else if (e.key === "Enter") pick(at, e.metaKey);
              else if (e.key === "Escape") onClose();
              else if (e.altKey && e.code === "KeyC") setMatchCase((c) => !c);
              else if (e.altKey && e.code === "KeyR") setRegex((r) => !r);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
          <button
            className={`find-toggle${matchCase ? " is-on" : ""}`}
            aria-pressed={matchCase}
            onClick={() => setMatchCase((c) => !c)}
            title="Match case (⌥C)"
          >
            Aa
          </button>
          <button className={`find-toggle${regex ? " is-on" : ""}`} aria-pressed={regex} onClick={() => setRegex((r) => !r)} title="Regular expression (⌥R)">
            .*
          </button>
        </div>
        <div className="find-files-list" ref={list} role="listbox" aria-label="Results">
          {!where && <p className="palette-empty">Pick a project or a thread, then ⇧⌘F searches its files.</p>}
          {error && <p className="palette-empty">{error.replace(/^Error: /, "")}</p>}
          {where && !error && query && found && !hits.length && <p className="palette-empty">Nothing matches.</p>}
          {groups.map((g) => {
            const { name, dir } = splitPath(g.path);
            return (
              <section key={g.path} className="find-file">
                <header className="find-file-head" title={g.path}>
                  <span className="file-name">{name}</span>
                  <span className="file-dir">{dir}</span>
                  <span className="find-file-n">{g.hits.length}</span>
                </header>
                {g.hits.map((h) => {
                  n++;
                  const i = n;
                  return (
                    <div
                      key={`${h.line}-${i}`}
                      role="option"
                      aria-selected={i === at}
                      className={`find-hit${i === at ? " is-hover" : ""}`}
                      onMouseMove={() => setAt(i)}
                      onClick={(e) => pick(i, e.metaKey)}
                    >
                      <span className="find-hit-line">{h.line}</span>
                      <code className="find-hit-text">
                        <Marked parts={rangeSegments(h.text, h.ranges)} />
                      </code>
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
        <footer className="palette-foot">
          <span className="find-count">
            {busy
              ? "Searching…"
              : found && query
                ? `${hits.length}${found.more ? "+" : ""} ${hits.length === 1 ? "match" : "matches"} in ${found.files} ${found.files === 1 ? "file" : "files"}`
                : ""}
          </span>
          <span>
            <kbd>↵</kbd> preview
          </span>
          <span>
            <kbd>⌘↵</kbd> editor
          </span>
        </footer>
      </div>
    </Scrim>
  );
}
