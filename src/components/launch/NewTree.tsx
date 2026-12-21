// New task's new worktree (LaunchDialog.tsx): its branch, named from the
// task until one is typed, beside where it's cut from (StartFrom.tsx).
// A fan-out's attempts share the branch as their names' start.
import { useEffect, useState } from "react";
import { takenBranches } from "../../nebula/fanout";
import type { Worktree } from "../../nebula/types";
import { FromField, type From } from "../StartFrom";

/** The branches a new one's name steers clear of: the project's on its
 *  machine, with a worktree or without (fanout.ts), and until those are read,
 *  its worktrees'. */
export function useTaken(runProject: string | null, worktrees: Worktree[]): Set<string> {
  const [read, setRead] = useState<Set<string>>(new Set());
  useEffect(() => {
    setRead(new Set());
    if (!runProject) return;
    let live = true;
    void takenBranches(runProject).then((t) => live && setRead(t));
    return () => void (live = false);
  }, [runProject, worktrees.length]);
  return new Set([...read, ...worktrees.map((w) => w.branch)]);
}

export function NewTree(p: {
  fanning: boolean;
  /** What's in the box: what was typed, else the name it will get. */
  branch: string;
  suggested: string;
  /** A pull request's own branch, which isn't yours to name. */
  fixed: boolean;
  onBranch: (b: string) => void;
  from: From;
}) {
  return (
    <div className="launch-new">
      <div className="field">
        <label htmlFor="launch-branch">{p.fanning ? "Branches start with" : "Branch"}</label>
        <input id="launch-branch" value={p.branch} readOnly={p.fixed} onChange={(e) => p.onBranch(e.target.value)} placeholder={p.suggested} spellCheck={false} />
      </div>
      <div>
        <FromField from={p.from} />
      </div>
    </div>
  );
}
