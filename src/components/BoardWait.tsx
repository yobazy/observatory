// Why a row on the board hasn't started (S155): the budget that holds it,
// or what its machine is short of, with Start anyway where that helps.
import { cancelPendingTask, startAnyway, type BatchTask } from "../nebula/batch";
import { kickBatches } from "../nebula/batchRunner";
import { holdOn, holdText, type Holds } from "../nebula/budgetHold";
import { useWaits } from "../nebula/launchRoom";

export function BoardWait({ batchId, task: t, holds }: { batchId: string; task: BatchTask; holds: Holds }) {
  const wait = useWaits().get(t.id);
  const hold = holdOn(t, holds);
  return (
    <div className="board-note">
      {hold ? <span>{holdText(hold)}</span> : wait && <span>Waiting: {wait.why}</span>}
      {(hold || (wait && !wait.own)) && (
        <button
          className="btn btn-sm"
          onClick={() => {
            if (startAnyway(batchId, t.id, hold ? "budget" : "load")) kickBatches();
          }}
          title={hold ? "Launch this task despite the budget; the others stay held" : "Launch this task now, whatever is short; the others go on waiting"}
        >
          Start anyway
        </button>
      )}
      <button className="btn btn-sm" title="Cancel queued task" onClick={() => cancelPendingTask(batchId, t.id)}>
        Cancel
      </button>
    </div>
  );
}
