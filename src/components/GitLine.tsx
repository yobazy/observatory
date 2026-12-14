// Where a branch's code stands, under its name, as small chips and marks
// that wrap rather than run off a narrow list: conflicts, the files changed
// and their lines (+ green, − red), commits to push, a branch never pushed,
// commits behind its upstream, and Review as an icon at the end. Each says
// itself in full on hover and to a screen reader.
import { useState } from "react";
import { request } from "../nebula/client";
import { changedFiles, neverPushed, type GitState } from "../nebula/git";
import { pushNote } from "../nebula/autopush";
import { usePushResult } from "../nebula/pushRunner";
import { relativeTime } from "../nebula/status";
import type { Worktree } from "../nebula/types";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { showChanges } from "./Inspector";
import { ToneMark } from "./Marks";

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

/** A checkout whose folder was deleted outside nebula: git can't say
 *  anything about it, so offer to take it off the list instead. */
function MissingLine({ worktree }: { worktree: Worktree }) {
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const remove = () =>
    setDialog({
      kind: "confirm",
      title: `Remove ${worktree.branch} from the list?`,
      message: `Its folder at ${worktree.path} is already gone. The sessions in it are removed too. The branch stays.`,
      confirm: "Remove",
      onConfirm: () => request("DeleteWorktree", { id: worktree.id, force: true }).then(() => {}),
    });
  return (
    <>
      <p className="git-line" title={worktree.path}>
        <span className="git-warn">The folder is gone</span>
        <button className="link-btn" onClick={remove}>
          Remove from list
        </button>
      </p>
      {dialog && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

/** A chip: its short form shown, its words on hover and for a screen reader. */
function Chip({ className, said, children }: { className?: string; said: string; children: React.ReactNode }) {
  return (
    <span className={`git-chip${className ? ` ${className}` : ""}`} title={said}>
      <span aria-hidden>{children}</span>
      <span className="sr-only">{said}</span>
    </span>
  );
}

function FileGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M2.2 1.2h3.6l2 2v5.6H2.2zM5.6 1.4v2h2" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}

function WarnGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M5 1.2 9.2 8.6H0.8z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5 4.2v2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="5" cy="7.4" r="0.6" fill="currentColor" />
    </svg>
  );
}

/** Two pages, the second marked: what changed, side by side. */
function ReviewGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
      <path d="M1.5 2.5h4v7h-4zM6.5 2.5h4v7h-4z" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M7.6 5h1.8M8.5 4.1v1.8M2.6 6h1.8" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}

/** Where the branch's code stands, in the order it matters: conflicts, then
 *  uncommitted work, then commits that aren't on the remote yet. */
export function GitLine({ git, worktree }: { git: GitState; worktree: Worktree }) {
  const pushed = usePushResult(worktree.id);
  if ("error" in git && git.missing) return <MissingLine worktree={worktree} />;
  if ("error" in git) {
    return (
      <p className="git-line" title={git.error}>
        <span className="git-muted">git: {git.error.split("\n")[0]}</span>
      </p>
    );
  }
  const files = changedFiles(git);
  const parts: React.ReactNode[] = [];
  // After a turn, when the card pushes the branch (autopush.ts).
  if (pushed)
    parts.push(
      <span className={pushed.ok ? "git-muted" : "git-warn"} role="status">
        {pushNote(pushed)}
      </span>,
    );
  if (!git.branch) parts.push(<span className="git-muted">Detached HEAD</span>);
  if (git.conflicted > 0) parts.push(<span className="git-warn">{git.conflicted} in conflict</span>);
  if (files > 0) {
    const lines = git.insertions > 0 || git.deletions > 0 ? `, ${git.insertions} lines added, ${git.deletions} removed` : "";
    parts.push(
      <span className="git-files" title={`${files} ${files === 1 ? "file" : "files"} changed: ${git.staged} staged, ${git.unstaged} modified, ${git.untracked} untracked`}>
        <span className="git-chip" aria-hidden>
          <FileGlyph />
          {files}
        </span>
        {git.insertions > 0 && (
          <span className="git-add" aria-hidden>
            +{git.insertions}
          </span>
        )}
        {git.deletions > 0 && (
          <span className="git-del" aria-hidden>
            −{git.deletions}
          </span>
        )}
        <span className="sr-only">
          {files} {files === 1 ? "file" : "files"} changed{lines}
        </span>
      </span>,
    );
  }
  if (git.ahead > 0 && !git.upstreamGone)
    parts.push(
      <Chip said={`${commits(git.ahead)} to push`}>↑{git.ahead}</Chip>,
    );
  if (neverPushed(git, worktree)) {
    const n = git.baseAhead ?? 0;
    parts.push(
      <span className="git-never" title={`${commits(n)} on this branch, never pushed`}>
        <span className="git-mark is-warn" aria-hidden>
          <WarnGlyph />
        </span>
        <span className="git-chip" aria-hidden>
          {commits(n)}
        </span>
        <span className="sr-only">{commits(n)}, never pushed</span>
      </span>,
    );
  }
  if (git.upstreamGone)
    parts.push(
      <Chip className="is-quiet" said={`${git.upstream} no longer exists on the remote: merged?`}>
        remote gone
      </Chip>,
    );
  if (git.behind > 0 && !git.upstreamGone)
    parts.push(
      <Chip className="is-behind" said={`${commits(git.behind)} behind ${git.upstream}`}>↓{git.behind}</Chip>,
    );
  if (parts.length === 0)
    parts.push(
      <span className="git-muted git-clean">
        <ToneMark tone="good" />
        {git.upstream ? "Clean, pushed" : "Clean"}
      </span>,
    );
  const reviewable = files > 0 || (!worktree.is_main && (git.baseAhead ?? 0) > 0);

  return (
    <p className="git-line">
      {parts.map((p, i) => (
        <span key={i} className="git-part">
          {p}
        </span>
      ))}
      {git.lastCommit && (
        <span className="git-last" title={git.lastCommit.subject}>
          {git.lastCommit.subject}
          <span className="git-age">{relativeTime(git.lastCommit.time * 1000)}</span>
        </span>
      )}
      {reviewable && (
        <button
          className="icon-btn git-review"
          onClick={() => showChanges(worktree.id)}
          aria-label={`Review ${files > 0 ? "the changes" : "what changed"} on ${worktree.branch}`}
          title={files > 0 ? "Review: the uncommitted changes, in the inspector" : "Review: what this branch changed, in the inspector"}
        >
          <ReviewGlyph />
        </button>
      )}
    </p>
  );
}
