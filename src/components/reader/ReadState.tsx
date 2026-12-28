// What the top of the Read view says, and what it says when it can't show
// the thread: a read that failed, with its reason and Retry.
import { nameIn } from "../../nebula/copies";
import { projectOfWorktree, useStore } from "../../nebula/store";
import { harnessLabel, relativeTime } from "../../nebula/status";
import type { Agent } from "../../nebula/types";
import { MachineTag } from "../MachineTag";
import { ReminderLine } from "./HoverTools";

/** Where the thread runs and how long it's been as it is, small, at the top
 *  of what it said, and its reminder when one's set; its plate, name and
 *  status are in the band above. */
export function ReaderWhere({ agent }: { agent: Agent }) {
  const at = useStore((s) => [projectOfWorktree(s, agent.worktree_id)?.name ?? "", nameIn(s.worktrees[agent.worktree_id]) ?? ""].join("\n"));
  const [project, branch] = at.split("\n");
  const where = [project, branch, harnessLabel(agent), relativeTime(agent.status_changed_at)];
  return (
    <>
      <p className="rd-where">
        {where.filter(Boolean).join(" · ")}
        <MachineTag id={agent.id} retry />
      </p>
      <ReminderLine agentId={agent.id} />
    </>
  );
}

export function ReadError({ reason, retrying, onRetry }: { reason: string; retrying: boolean; onRetry: () => void }) {
  return (
    <div className="rd-read-error" role="alert">
      <p className="rd-read-error-head">Couldn't read this thread</p>
      <p className="rd-read-error-why">{reason}.</p>
      <p className="rd-read-error-why">It tries again every few seconds.</p>
      <button className="btn btn-sm" onClick={onRetry} disabled={retrying} aria-busy={retrying}>
        {retrying ? "Retrying…" : "Retry"}
      </button>
    </div>
  );
}
