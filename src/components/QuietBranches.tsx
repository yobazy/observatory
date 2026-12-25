// The foot of a project's narrow list: its branches with no thread on them
// and nothing in them that main or a merged pull request lacks, folded under one line that opens them.
import { finishedCopy } from "../nebula/copies";
import { useState, type ReactNode } from "react";
import { worktreeAgents, worktreeTerminals, type State } from "../nebula/store";
import { noteOf } from "../nebula/branchNotes";
import { nothingLeft } from "../nebula/quietBranches";
import type { Worktree } from "../nebula/types";
import "./quietBranches.css";

/** Whether the narrow list folds this checkout away: no open thread or shell,
 *  no note of yours, not where the thread you're in is, and nothing left. */
export function isQuiet(s: State, wt: Worktree): boolean {
  const open = s.selectedSession && "Agent" in s.selectedSession ? s.agents[s.selectedSession.Agent] : null;
  return (
    nothingLeft(wt, s.git[wt.id], s.prs[wt.id]) &&
    open?.worktree_id !== wt.id &&
    !worktreeAgents(s, wt.id).length &&
    !worktreeTerminals(s, wt.id).length &&
    !noteOf(s.prefs, wt.path)
  );
}

export function QuietBranches({ worktrees, children }: { worktrees: Worktree[]; children: (wt: Worktree) => ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!worktrees.length) return null;
  return (
    <>
      <button
        className="archived-toggle quiet-toggle"
        aria-expanded={open}
        title="No open threads on them, and everything in them is in main or a merged pull request"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "Hide" : "Show"} {worktrees.length} quiet {worktrees.length === 1 ? "branch" : "branches"}
      </button>
      {open && worktrees.map(children)}
    </>
  );
}

/** Whether merged copies fold into one row: one switch, so the user's pick is
 *  one word to change. */
export const FOLD_COPIES: boolean = true;

/** Whether the narrow list folds this copy away: over with (copyFinished), no
 *  note of yours, and not where the thread you're in is. */
export function isFinishedCopy(s: State, wt: Worktree): boolean {
  const open = s.selectedSession && "Agent" in s.selectedSession ? s.agents[s.selectedSession.Agent] : null;
  return finishedCopy(s, wt) && open?.worktree_id !== wt.id && !noteOf(s.prefs, wt.path);
}

/** The copies of merged pull requests, as one row that opens. */
export function FinishedCopies({ worktrees, children }: { worktrees: Worktree[]; children: (wt: Worktree) => ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!worktrees.length) return null;
  return (
    <>
      <button className="archived-toggle quiet-toggle" aria-expanded={open} title="Their pull requests have merged, with nothing unsaved and no thread in them" onClick={() => setOpen((v) => !v)}>
        {open ? "Hide" : "Show"} {worktrees.length} finished {worktrees.length === 1 ? "copy" : "copies"}
      </button>
      {open && worktrees.map(children)}
    </>
  );
}
