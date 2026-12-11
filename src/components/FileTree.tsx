// The checkout's files as a tree, docked left of the terminal (⇧⌘E, or Tree
// on the files shelf). Coloured by git status, the files the task has shown
// marked, filterable by name, and kept current by files.rs's watcher. Only
// the rows in view are drawn, so a big repo scrolls smoothly.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { allFiles, currentRoot, fileStatuses, listDir, openFile, watchFiles } from "../nebula/files";
import {
  filteredRows,
  folderMarks,
  treeRows,
  windowOf,
  type DirEntry,
  type GitMark,
  type TreeRow,
} from "../nebula/fileText";
import { flash, getState, useAppState } from "../nebula/store";
import { ContextMenu, type MenuItem } from "./Menu";
import { openFileIn } from "./Preview";
import { sendFile } from "./Files";

const ROW_H = 24;

const MARK_LETTER: Record<GitMark, string> = {
  modified: "M",
  added: "A",
  deleted: "D",
  renamed: "R",
  untracked: "U",
  conflict: "!",
};

const MARK_WORDS: Record<GitMark, string> = {
  modified: "changed",
  added: "added",
  deleted: "deleted",
  renamed: "renamed",
  untracked: "new, not in git yet",
  conflict: "in conflict",
};

/** Whether the tree is showing, remembered across launches. */
export function useTreeShown(): [boolean, (v: boolean | ((v: boolean) => boolean)) => void] {
  const [shown, setShown] = useState(() => {
    try {
      return localStorage.getItem("observatory.tree") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("observatory.tree", shown ? "1" : "0");
    } catch {
      // A convenience: it starts hidden next launch.
    }
  }, [shown]);
  // A thread's Files tab asks for it from inside the terminal pane.
  useEffect(() => {
    const toggle = () => setShown((s) => !s);
    window.addEventListener("observatory:toggle-tree", toggle);
    return () => window.removeEventListener("observatory:toggle-tree", toggle);
  }, []);
  return [shown, setShown];
}

export const toggleTree = () => window.dispatchEvent(new Event("observatory:toggle-tree"));

export function FileTree({ onClose }: { onClose: () => void }) {
  const state = useAppState();
  const where = useMemo(() => currentRoot(state), [state.selectedSession, state.selectedProject, state.worktrees]);
  const root = where?.root ?? "";
  const [children, setChildren] = useState<Record<string, DirEntry[]>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [marks, setMarks] = useState<Record<string, GitMark>>({});
  const [filter, setFilter] = useState("");
  const [everything, setEverything] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 400 });
  const [focus, setFocus] = useState(0);
  const [menu, setMenu] = useState<{ row: TreeRow; x: number; y: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const loaded = useRef(children);
  loaded.current = children;
  // What arrives for a checkout that's no longer shown is dropped.
  const current = useRef(root);
  current.current = root;

  const read = useCallback(
    async (dir: string) => {
      if (!root) return;
      try {
        const got = await listDir(root, dir);
        if (current.current !== root) return;
        setChildren((c) => ({ ...c, [dir]: got }));
        setError(null);
      } catch (e) {
        if (!dir) setError(String(e).replace(/^Error: /, ""));
      }
    },
    [root],
  );
  const marksFor = useCallback(
    (of: string) =>
      void fileStatuses(of).then(
        (m) => current.current === of && setMarks(m),
        () => current.current === of && setMarks({}),
      ),
    [],
  );
  const refresh = useCallback(() => {
    if (!root) return;
    for (const dir of Object.keys(loaded.current)) void read(dir);
    marksFor(root);
    setEverything(null);
  }, [root, read, marksFor]);

  // A new checkout starts closed, read fresh, and watched.
  useEffect(() => {
    setChildren({});
    setOpen(new Set());
    setFilter("");
    setEverything(null);
    if (!root) return;
    setMarks({});
    void read("");
    marksFor(root);
    let soon: ReturnType<typeof setTimeout> | null = null;
    const stop = watchFiles(root, () => {
      if (soon) clearTimeout(soon);
      soon = setTimeout(refresh, 150);
    });
    return () => {
      stop();
      if (soon) clearTimeout(soon);
    };
  }, [root]);

  // Filtering looks through every file, not just the folders opened so far.
  useEffect(() => {
    if (!filter.trim() || everything || !root) return;
    void allFiles(root).then(setEverything, () => setEverything([]));
  }, [filter, everything, root]);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => setScroll({ top: el.scrollTop, height: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const rows = useMemo(
    () => (filter.trim() ? (everything ? filteredRows(everything, filter) : []) : treeRows(children, open)),
    [children, open, filter, everything],
  );
  const dirMarks = useMemo(() => folderMarks(marks), [marks]);
  const agentId = where?.agent;
  const touched = useMemo(() => {
    const shelf = agentId ? state.shelf[agentId] ?? [] : [];
    return new Set(shelf.map((i) => (i.path.startsWith(`${root}/`) ? i.path.slice(root.length + 1) : "")).filter(Boolean));
  }, [agentId, state.shelf, root]);

  const toggle = (entry: DirEntry) => {
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(entry.path)) next.delete(entry.path);
      else {
        next.add(entry.path);
        if (!loaded.current[entry.path]) void read(entry.path);
      }
      return next;
    });
  };
  const activate = (row: TreeRow, editor = false) => {
    if (row.entry.dir) return toggle(row.entry);
    if (editor) void openFileIn(`${root}/${row.entry.path}`, "editor");
    else void openFile(root, row.entry.path, agentId);
  };

  const actions = (row: TreeRow): MenuItem[] => {
    const full = `${root}/${row.entry.path}`;
    const agent = agentId ? getState().agents[agentId] : undefined;
    const items: MenuItem[] = row.entry.dir
      ? [{ label: row.open ? "Collapse" : "Expand", run: () => toggle(row.entry) }]
      : [
          { label: "Open here", run: () => void openFile(root, row.entry.path, agentId) },
          { label: "Open in the editor", run: () => void openFileIn(full, "editor") },
        ];
    if (agent && !row.entry.dir) items.push({ label: `Send to ${agent.name}`, run: () => void sendFile(agent, full) });
    items.push(
      { label: "Show in Finder", run: () => void openFileIn(full, "finder"), separated: true },
      {
        label: "Copy path",
        run: () =>
          void navigator.clipboard.writeText(full).then(
            () => flash("Copied the path", 1500),
            () => flash("Couldn't copy that"),
          ),
      },
    );
    return items;
  };

  const { first, last } = windowOf(rows.length, ROW_H, scroll.top, scroll.height);
  const shown = rows.slice(first, last);
  const changed = Object.keys(marks).length;

  return (
    <aside className="file-tree" aria-label="Files">
      <header className="file-tree-head top-band">
        <span className="file-tree-title">Files</span>
        <span className="file-tree-where" title={root}>
          {where?.name ?? ""}
        </span>
        {changed > 0 && (
          <span className="file-tree-changed" title={`${changed} ${changed === 1 ? "file differs" : "files differ"} from the last commit`}>
            {changed} changed
          </span>
        )}
        <button className="icon-btn" onClick={refresh} aria-label="Reread" title="Reread the files">
          ↻
        </button>
        <button className="icon-btn" onClick={onClose} aria-label="Hide the files" title="Hide (⇧⌘E)">
          ×
        </button>
      </header>
      <input
        className="file-tree-filter"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
          setFocus(0);
          list.current?.scrollTo({ top: 0 });
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            list.current?.focus();
          } else if (e.key === "Escape" && filter) {
            e.stopPropagation();
            setFilter("");
          }
        }}
        placeholder="Filter by name"
        aria-label="Filter files by name"
        spellCheck={false}
      />
      <div
        ref={list}
        className="file-tree-list"
        role="tree"
        aria-label={where ? `Files in ${where.name}` : "Files"}
        tabIndex={0}
        onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
        onKeyDown={(e) => {
          const row = rows[focus];
          const go = (i: number) => {
            const next = Math.max(0, Math.min(rows.length - 1, i));
            setFocus(next);
            const el = list.current;
            if (el && (next * ROW_H < el.scrollTop || (next + 1) * ROW_H > el.scrollTop + el.clientHeight))
              el.scrollTop = next * ROW_H - el.clientHeight / 2;
          };
          if (e.key === "ArrowDown") go(focus + 1);
          else if (e.key === "ArrowUp") go(focus - 1);
          else if (e.key === "ArrowRight" && row?.entry.dir && !row.open) toggle(row.entry);
          else if (e.key === "ArrowLeft" && row?.entry.dir && row.open) toggle(row.entry);
          else if (e.key === "Enter" && row) activate(row, e.metaKey);
          else return;
          e.preventDefault();
        }}
      >
        {error && <p className="file-tree-empty">{error}</p>}
        {!where && <p className="file-tree-empty">Pick a project or a thread to see its files.</p>}
        {where && !error && filter.trim() && everything && !rows.length && (
          <p className="file-tree-empty">No file called “{filter.trim()}”.</p>
        )}
        <div style={{ height: rows.length * ROW_H, position: "relative" }}>
          {shown.map((row, i) => {
            const at = first + i;
            const mark = row.entry.dir ? dirMarks[row.entry.path] : marks[row.entry.path];
            return (
              <div
                key={row.entry.path}
                role="treeitem"
                aria-expanded={row.entry.dir ? row.open : undefined}
                aria-selected={at === focus}
                aria-level={row.depth + 1}
                className={`tree-row${at === focus ? " is-focus" : ""}${row.entry.ignored ? " is-ignored" : ""}${mark ? ` is-${mark}` : ""}`}
                style={{ top: at * ROW_H, paddingLeft: 10 + row.depth * 14 }}
                title={`${row.entry.path}${mark ? `\n${MARK_WORDS[mark]}` : ""}${touched.has(row.entry.path) ? "\nShown by this task" : ""}`}
                onClick={(e) => {
                  setFocus(at);
                  activate(row, e.metaKey);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setFocus(at);
                  setMenu({ row, x: e.clientX, y: e.clientY });
                }}
              >
                <span className="tree-chev" aria-hidden>
                  {row.entry.dir ? (row.open ? "▾" : "▸") : ""}
                </span>
                <span className="tree-name">{row.entry.name}</span>
                {touched.has(row.entry.path) && <span className="tree-touched" aria-label="Shown by this task" />}
                {mark && !row.entry.dir && <span className="tree-mark">{MARK_LETTER[mark]}</span>}
                {mark && row.entry.dir && <span className="tree-dot" aria-hidden />}
              </div>
            );
          })}
        </div>
      </div>
      {menu && <ContextMenu items={actions(menu.row)} x={menu.x} y={menu.y} label={menu.row.entry.name} onClose={() => setMenu(null)} />}
    </aside>
  );
}
