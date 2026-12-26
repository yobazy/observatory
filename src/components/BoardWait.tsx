// Why a row on the board hasn't started (S155): the budget that holds it,
// or what its machine is short of, with Start anyway where that helps.
import { DispatchSchedule } from "./DispatchSchedule";
import { useState } from "react";
import { cancelQueuedTask } from "../nebula/leadStarts";
import { flash, useAppState } from "../nebula/store";
import { useBatches, startAnyway, type BatchTask } from "../nebula/batch";
import { kickBatches } from "../nebula/batchRunner";
import { clearDependency, reschedule } from "../nebula/batchSchedule";
import { deadEnd, withdrawn } from "../nebula/dispatchPolicy";
import { holdOn, holdText, type Holds } from "../nebula/budgetHold";
import { useWaits } from "../nebula/launchRoom";
import { selectAgent } from "./selectAgent";

const TOO_LATE = "The schedule wasn’t changed: this task has already started or left the queue.";

export function BoardWait({ batchId, task: t, holds }: { batchId: string; task: BatchTask; holds: Holds }) {
  const [draft, setDraft] = useState<Pick<BatchTask, "policy"> | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const cancel = async () => {
    setCancelling(true);
    try {
      if (!(await cancelQueuedTask(batchId, t.id))) flash("Couldn’t cancel. The task may have moved or started.");
    } catch {
      flash("Couldn’t confirm cancellation with the lead’s machine. Check Dispatch and try again.");
    } finally {
      setCancelling(false);
    }
  };
  const tasks = useBatches().find((b) => b.id === batchId)?.tasks ?? [];
  const wait = useWaits().get(t.id);
  const agents = useAppState().agents;
  const holder = wait?.by ? agents[wait.by] : undefined;
  const hold = holdOn(t, holds);
  return (
    <div className="board-note">
      {!t.origin && !t.launch && !t.kind && !t.report && <DispatchSchedule task={{ ...t, ...draft, needsChoice: false }}
        earlier={tasks.slice(0, tasks.indexOf(t)).filter((x) => !withdrawn(x) || x.id === (draft ?? t).policy?.after)}
        change={(policy) => setDraft({ policy })} />}
      {draft && <>
        <button className="btn btn-sm" disabled={cancelling} onClick={() => {
          if (reschedule(batchId, t.id, draft.policy)) kickBatches();
          else flash(TOO_LATE);
          setDraft(null);
        }}>Apply schedule</button>
        <button className="link-btn" onClick={() => setDraft(null)}>Discard</button>
        <span>The current schedule stays active until you apply.</span>
      </>}
      {hold ? <span>{holdText(hold)}</span> : wait && <span>Waiting: {wait.why}</span>}
      {!hold && holder && <button className="link-btn" onClick={() => selectAgent(holder)}>Open {holder.name}</button>}
      {deadEnd(t, tasks) && (
        <button
          className="btn btn-sm"
          disabled={cancelling}
          title="Stop waiting for the task that was cancelled or is gone; the rest of the schedule stays"
          onClick={() => {
            if (clearDependency(batchId, t.id)) kickBatches();
            else flash(TOO_LATE);
            // A draft made before this still has the dependency in it.
            setDraft(null);
          }}
        >
          Clear dependency
        </button>
      )}
      {(hold || (wait && !wait.own)) && (
        <button
          className="btn btn-sm"
          disabled={cancelling}
          onClick={() => {
            if (startAnyway(batchId, t.id, hold ? "budget" : "load")) kickBatches();
          }}
          title={hold ? "Launch this task despite the budget; the others stay held" : "Launch this task now, whatever is short; the others go on waiting"}
        >
          Start anyway
        </button>
      )}
      <button className="btn btn-sm" title="Cancel queued task" disabled={cancelling} onClick={cancel}>
        {cancelling ? "Cancelling…" : "Cancel"}
      </button>
    </div>
  );
}
