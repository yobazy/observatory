// The inspector's Changes tab: the checkout's diff against its base (the
// whole branch, or what's not committed yet), file by file with +/−
// counts. A file opens to its diff, unified and colored by language.
// Commenting on lines stays in the full review (Review.tsx).
import { Fragment, memo, useEffect, useMemo, useState } from "react";
import { useAppState } from "../nebula/store";
import { changedFiles } from "../nebula/git";
import { baseBranch, loadDiff, openReview, type Diff, type DiffFile } from "../nebula/diff";
import { highlightLine, languageOf } from "../nebula/highlight";
import type { Agent, Worktree } from "../nebula/types";
import { ShipButton } from "./Sessions";
import { Empty } from "./Marks";

/** Files longer than this start folded, as in the full review. */
const FOLD_LINES = 1_200;

const STATUS_MARK: Record<DiffFile["status"], string> = { added: "A", untracked: "U", deleted: "D", renamed: "R", modified: "M" };

type Scope = "branch" | "uncommitted";

export function InspectorChanges({ worktree, agent }: { worktree: Worktree; agent: Agent | undefined }) {
  const state = useAppState();
  const git = state.git[worktree.id];
  const status = git && !("error" in git) ? git : null;
  const base = baseBranch(worktree);
  const [scope, setScope] = useState<Scope>(base ? "branch" : "uncommitted");
  const [diff, setDiff] = useState<Diff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [asked, setAsked] = useState(0);
  // Read again whenever git says the checkout moved, or when asked.
  const moved = status ? [status.head, changedFiles(status), status.insertions, status.deletions, status.baseAhead].join(":") : "";
  useEffect(() => {
    let live = true;
    loadDiff(worktree, scope).then(
      (d) => {
        if (!live) return;
        setDiff(d);
        setError(null);
      },
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
    // The worktree row is replaced on every store write; its id and path are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worktree.id, worktree.path, scope, moved, asked]);

  const totals = useMemo(
    () => diff?.files.reduce((t, f) => ({ add: t.add + f.insertions, del: t.del + f.deletions }), { add: 0, del: 0 }),
    [diff],
  );
  const toggle = (path: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div className="insp-changes">
      <div className="insp-bar">
        {base && (
          <div className="segmented segmented-sm" role="radiogroup" aria-label="Changes since">
            {(["branch", "uncommitted"] as const).map((s) => (
              <button
                key={s}
                role="radio"
                aria-checked={scope === s}
                className={scope === s ? "is-on" : ""}
                onClick={() => setScope(s)}
                title={s === "branch" ? `Everything since this branch left ${base}, committed or not` : "Only what isn't committed yet"}
              >
                {s === "branch" ? "Branch" : "Uncommitted"}
              </button>
            ))}
          </div>
        )}
        {totals && diff && diff.files.length > 0 && (
          <span className="insp-total">
            {diff.files.length} {diff.files.length === 1 ? "file" : "files"} <span className="git-add">+{totals.add}</span>{" "}
            <span className="git-del">−{totals.del}</span>
          </span>
        )}
        <span className="insp-bar-end">
          <button className="icon-btn" onClick={() => setAsked((n) => n + 1)} aria-label="Read the diff again" title="Read the diff again">
            ↻
          </button>
          {status && <ShipButton worktree={worktree} git={status} />}
          {diff && diff.files.length > 0 && (
            <button className="btn btn-sm" onClick={() => openReview(worktree.id, agent?.id ?? null)} title="Open the full review, to comment on lines and send the comments to the agent">
              Review…
            </button>
          )}
        </span>
      </div>
      <div className="insp-scroll">
        {error ? (
          <p className="insp-empty">Couldn't read the diff: {error}</p>
        ) : !diff ? (
          <p className="insp-empty">Reading the diff…</p>
        ) : diff.files.length === 0 ? (
          <Empty
            className="insp-empty"
            icon="file"
            mark="good"
            line={scope === "uncommitted" ? "Nothing uncommitted. Files a thread edits show here until they're committed." : `No changes since ${base}. What this branch changes shows here.`}
            action={scope === "uncommitted" && base ? { label: "Show branch", run: () => setScope("branch") } : undefined}
          />
        ) : (
          <ul className="insp-files" aria-label="Changed files">
            {diff.files.map((f) => (
              <li key={`${scope}:${f.path}`}>
                <FileRow file={f} open={open.has(f.path)} onToggle={() => toggle(f.path)} />
                {open.has(f.path) && <FileLines file={f} />}
              </li>
            ))}
            {diff.truncated && <li className="insp-empty">The diff was too large to show whole.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

function FileRow({ file, open, onToggle }: { file: DiffFile; open: boolean; onToggle: () => void }) {
  const cut = file.path.lastIndexOf("/");
  return (
    <button className={`insp-file${open ? " is-open" : ""}`} aria-expanded={open} onClick={onToggle} title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
      <span className={`review-mark mark-${file.status}`} aria-label={file.status}>
        {STATUS_MARK[file.status]}
      </span>
      <span className="insp-file-name">
        <span className="insp-file-base">{file.path.slice(cut + 1)}</span>
        {cut > 0 && (
          <span className="insp-file-dir">
            <bdi>{file.path.slice(0, cut)}</bdi>
          </span>
        )}
      </span>
      <span className="review-stat">
        {file.insertions > 0 && <span className="git-add">+{file.insertions}</span>}
        {file.deletions > 0 && <span className="git-del">−{file.deletions}</span>}
      </span>
    </button>
  );
}

// Memoized: the panel redraws on every store write, and coloring each line
// again each time would keep an open diff busy while nothing in it changed.
const FileLines = memo(function FileLines({ file }: { file: DiffFile }) {
  const count = file.hunks.reduce((n, h) => n + h.lines.length, 0);
  const [shown, setShown] = useState(count <= FOLD_LINES);
  const lang = languageOf(file.path);
  if (file.binary || file.tooBig) return <p className="insp-note">{file.tooBig ? "Too large to show." : "Binary file, not shown."}</p>;
  if (!file.hunks.length) return <p className="insp-note">{file.status === "renamed" ? "Renamed, no content changes." : "Empty file."}</p>;
  if (!shown)
    return (
      <p className="insp-note">
        {count.toLocaleString()} lines.{" "}
        <button className="link-btn" onClick={() => setShown(true)}>
          Show them
        </button>
      </p>
    );
  return (
    <div className="insp-diff" role="table" aria-label={`Changes in ${file.path}`}>
      {file.hunks.map((h, hi) => (
        <Fragment key={hi}>
          {/* Between hunks, and over one that names where it is. */}
          {(hi > 0 || /^@@[^@]*@@\s*\S/.test(h.header)) && (
            <div className="idl idl-hunk" role="row">
              <span role="cell">{h.header.replace(/^@@[^@]*@@\s?/, "") || "⋯"}</span>
            </div>
          )}
          {h.lines.map((l, li) => (
            <div key={li} className={`idl idl-${l.kind}`} role="row">
              <span role="cell" className="idl-no">
                {l.new ?? l.old}
              </span>
              <span role="cell" className="idl-sign" aria-label={l.kind === "add" ? "added" : l.kind === "del" ? "removed" : undefined}>
                {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
              </span>
              <code role="cell" className="idl-text" dangerouslySetInnerHTML={{ __html: highlightLine(l.text, lang) || " " }} />
            </div>
          ))}
        </Fragment>
      ))}
    </div>
  );
});
