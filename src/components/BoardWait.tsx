// Why a row on the board hasn't started (S155): the budget that holds it,
// or what its machine is short of, with Start anyway where that helps.
import { DispatchSchedule } from "./DispatchSchedule";
import { useState } from "react";
import { cancelQueuedTask } from "../nebula/leadStarts";
import { flash } from "../nebula/store";
import { useBatches, updateTask, startAnyway, type BatchTask } from "../nebula/batch";
import { kickBatches } from "../nebula/batchRunner";
import { holdOn, holdText, type Holds } from "../nebula/budgetHold";
import { useWaits } from "../nebula/launchRoom";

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
  const hold = holdOn(t, holds);
  return (
    <div className="board-note">
      {!t.origin && !t.launch && !t.kind && !t.report && <DispatchSchedule task={{ ...t, ...draft, needsChoice: false }}
        earlier={tasks.slice(0, tasks.indexOf(t))}
        change={(policy) => setDraft({ policy })} />}
      {draft && <>
        <button className="btn btn-sm" disabled={cancelling} onClick={() => {
          updateTask(batchId, t.id, draft);
          setDraft(null);
          kickBatches();
        }}>Apply schedule</button>
        <button className="link-btn" onClick={() => setDraft(null)}>Discard</button>
        <span>The current schedule stays active until you apply.</span>
      </>}
      {hold ? <span>{holdText(hold)}</span> : wait && <span>Waiting: {wait.why}</span>}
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
