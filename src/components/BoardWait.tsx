// Why a row on the board hasn't started (S155): the budget that holds it,
// or what its machine is short of, with Start anyway where that helps.
import { startAnyway, type BatchTask } from "../nebula/batch";
import { kickBatches } from "../nebula/batchRunner";
import { holdOn, holdText, type Holds } from "../nebula/budgetHold";
import { useWaits } from "../nebula/launchRoom";

export function BoardWait({ batchId, task: t, holds }: { batchId: string; task: BatchTask; holds: Holds }) {
  const wait = useWaits().get(t.id);
  const hold = holdOn(t, holds);
  if (!hold && !wait) return null;
  return (
    <div className="board-note">
      <span>{hold ? holdText(hold) : `Waiting: ${wait!.why}`} </span>
      {(hold || !wait!.own) && (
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
    </div>
  );
}
