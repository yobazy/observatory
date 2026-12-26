// Schedule edits on a task that's already in Dispatch's line. The runner may
// have claimed it since the row was drawn, so each edit rechecks the stored
// state, as cancelPendingTask does, and says whether it took.
// Value imports name their .ts files: the tests load this module in Node.
import { allBatches, updateTask } from "./batch.ts";
import { deadEnd, type Policy } from "./dispatchPolicy.ts";

/** Put a pending task on another schedule, or none. False once it's started. */
export function reschedule(batchId: string, taskId: string, policy: Policy | undefined): boolean {
  const t = allBatches().find((b) => b.id === batchId)?.tasks.find((x) => x.id === taskId);
  if (t?.state !== "pending") return false;
  updateTask(batchId, taskId, { policy });
  return true;
}

/** Stop a pending task waiting for one that was cancelled or is gone, the
 *  rest of its schedule kept. False when there's no such wait to clear. */
export function clearDependency(batchId: string, taskId: string): boolean {
  const tasks = allBatches().find((b) => b.id === batchId)?.tasks ?? [];
  const t = tasks.find((x) => x.id === taskId);
  if (!t || !deadEnd(t, tasks)) return false;
  return reschedule(batchId, taskId, { ...t.policy, after: undefined });
}
