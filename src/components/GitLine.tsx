// Where a branch's code stands, under its name, as small chips and marks
// that wrap rather than run off a narrow list: conflicts, the files changed
// and their lines (+ green, − a muted red), commits to push (amber when the
// branch was never pushed), and commits behind its upstream. The files chip
// is the Review button; with nothing uncommitted, the branch's commits are.
// Each says itself in full on hover and to a screen reader.
import { treeName } from "../nebula/copies";
import { useState } from "react";
import { request } from "../nebula/client";
import { isDetached } from "../nebula/branches";
import { changedFiles, neverPushed, type GitState } from "../nebula/git";
import { pushNote } from "../nebula/autopush";
import { capped } from "../nebula/mainSync";
import { usePushResult } from "../nebula/pushRunner";
import { relativeTime } from "../nebula/status";
import type { Worktree } from "../nebula/types";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { showChanges } from "./Inspector";
import { FileGlyph, PushGlyph, ToneMark } from "./Marks";

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

/** A checkout whose folder was deleted outside nebula: git can't say
 *  anything about it, so offer to take it off the list instead. */
function MissingLine({ worktree }: { worktree: Worktree }) {
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const remove = () =>
    setDialog({
      kind: "confirm",
      title: `Remove ${treeName(worktree)} from the list?`,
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

/** Where the branch's code stands, in the order it matters: conflicts, then
 *  uncommitted work, then commits that aren't on the remote yet. */
export function GitLine({ git, worktree, compact, landed }: {
  git: GitState;
  worktree: Worktree;
  /** In the narrow list: nothing to say is no line. */
  compact?: boolean;
  /** Its PR is merged or closed, so its commits are no longer news. */
  landed?: boolean;
}) {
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
  // Listed as a copy of something, its name already says it.
  if (!git.branch && !isDetached(worktree)) parts.push(<span className="git-muted">On no branch</span>);
  if (git.conflicted > 0) parts.push(<span className="git-warn">{git.conflicted} in conflict</span>);
  const reviewable = files > 0 || (!worktree.is_main && (git.baseAhead ?? 0) > 0);
  const review = (what: string) => ({ onClick: () => showChanges(worktree.id), title: `Review ${what}, in the inspector` });
  if (files > 0) {
    const lines = git.insertions > 0 || git.deletions > 0 ? `, ${git.insertions} lines added, ${git.deletions} removed` : "";
    parts.push(
      <button
        className="git-files git-reviewable"
        onClick={() => showChanges(worktree.id)}
        title={`${files} ${files === 1 ? "file" : "files"} changed: ${git.staged} staged, ${git.unstaged} modified, ${git.untracked} untracked. Review them in the inspector`}
      >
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
          Review {files} {files === 1 ? "file" : "files"} changed{lines}
        </span>
      </button>,
    );
  }
  if (git.ahead > 0 && !git.upstreamGone)
    parts.push(
      <Chip said={`${commits(git.ahead)} to push`}>
        <PushGlyph />
        {git.ahead}
      </Chip>,
    );
  // Never pushed: its commits as the push chip, in amber. With nothing
  // uncommitted, they're what Review shows.
  const never = neverPushed(git, worktree);
  if (never) {
    const n = git.baseAhead ?? 0;
    const said = `${commits(n)} on this branch, never pushed`;
    const chip = (
      <span className="git-chip is-never" aria-hidden>
        <PushGlyph />
        {n}
      </span>
    );
    parts.push(
      files === 0 ? (
        <button className="git-reviewable" {...review(`what this branch changed (${said})`)}>
          {chip}
          <span className="sr-only">Review {said}</span>
        </button>
      ) : (
        <span title={said}>
          {chip}
          <span className="sr-only">{said}</span>
        </span>
      ),
    );
  } else if (reviewable && files === 0 && !landed) {
    const n = git.baseAhead ?? 0;
    parts.push(
      <button className="git-reviewable" {...review("what this branch changed")}>
        <span className="git-chip" aria-hidden>
          {commits(n)}
        </span>
        <span className="sr-only">Review the branch's {commits(n)}</span>
      </button>,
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
      <Chip className="is-behind" said={`${commits(git.behind)} behind ${git.upstream}`}>
        <PushGlyph down />
        {capped(git.behind)}
      </Chip>,
    );
  if (parts.length === 0 && compact) return null;
  if (parts.length === 0)
    parts.push(
      <span className="git-muted git-clean">
        <ToneMark tone="good" />
        {git.upstream ? "Clean, pushed" : "Clean"}
      </span>,
    );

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
    </p>
  );
}
