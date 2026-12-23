// A lead's started tasks on their way to being threads: how each one's launch
// went is noted by the copy of the app whose Dispatch has it, and told to the
// lead by the one that holds the lead. What another copy has waiting is taken
// over by the holder, so a START left in an app that's closed goes all the
// same; both sides ask the lead's shared notes first (leadShared.ts), so no
// task starts twice.
import { addBatch, allBatches, cancelPendingTask, dropBatch, newTaskBatch, type BatchTask } from "./batch";
import { allCards } from "./cards";
import { LINE_PREFIX } from "./lead";
import { leadActs, reportLine, updateLeadActs, type LeadTask, type Report } from "./leadActions";
import { isMine } from "./leadBook";
import { noteDid } from "./leadDeskStore";
import { handNow } from "./leadHandNow";
import { CANCELLED_START, canTakeOver, claimLaunch, QUEUED_MS, STARTING_MS, takeOver } from "./leadShared";
import { HOST, patchTask, syncActs } from "./leadSharedBook";
import { tellNews } from "./leadTell";
import { byLead } from "./lineage";
import { getState } from "./store";

const under = new Set<string>();
const once = (id: string, go: () => Promise<unknown>) => {
  if (under.has(id)) return;
  under.add(id);
  void go()
    .catch(() => {})
    .finally(() => under.delete(id));
};

const batchTask = (rec: LeadTask) => allBatches().find((b) => b.id === rec.batchId)?.tasks.find((t) => t.id === rec.taskId);
const cancelling = new Set<string>();
export const cancellingStart = (id: string) => cancelling.has(id);

/** Win against launch and takeover in the shared record before showing
 *  Cancelled locally. The app may quit before the next runner tick. */
export async function cancelQueuedTask(batchId: string, taskId: string): Promise<boolean> {
  const rec = leadActs().tasks.find((t) => t.taskId === taskId && t.batchId === batchId);
  if (!rec) return cancelPendingTask(batchId, taskId);
  if (batchTask(rec)?.state !== "pending" || cancelling.has(taskId)) return false;
  cancelling.add(taskId);
  try {
    const won = await syncActs(rec.leadId, (s) => {
      const t = s.tasks.find((x) => x.taskId === taskId);
      if (!t || t.host !== HOST || t.launching || t.agentId || t.told || t.failed !== undefined) return null;
      return { ...s, tasks: s.tasks.map((x) => (x === t ? { ...t, failed: CANCELLED_START } : x)) };
    });
    return won && cancelPendingTask(batchId, taskId);
  } finally {
    cancelling.delete(taskId);
  }
}

/** Whether Dispatch may start this task now: another copy may have taken a
 *  lead's over, or be starting it. Throws when that can't be told: it waits. */
export async function mayLaunch(t: Pick<BatchTask, "id">, batchId: string): Promise<boolean> {
  const rec = leadActs().tasks.find((x) => x.taskId === t.id);
  if (!rec || rec.host === undefined) return true;
  await handMay(rec);
  const mine = await syncActs(rec.leadId, (s) => claimLaunch(s, t.id, HOST));
  if (!mine) dropBatch(batchId);
  return mine;
}

const WAIT_TOLD_MS = 5 * 60_000;
const unspent = new Map<string, number>();
/** A serve starts nothing once it's switched off: the task is for whoever has
 *  the lead next. Nor under a budget before it has added up what was spent,
 *  which it hasn't when it's only just begun. Throws when it has to wait. */
async function handMay(rec: LeadTask) {
  const hand = handNow();
  if (!hand) return;
  await hand.refresh();
  if (!hand.on()) throw new Error("it's switched off");
  const { prefs, usage } = getState();
  if (usage || !(prefs.dailyBudget || prefs.weeklyBudget || allCards()[rec.projectId]?.dailyBudget)) return void unspent.delete(rec.taskId);
  const since = unspent.get(rec.taskId) ?? Date.now();
  unspent.set(rec.taskId, since);
  if (Date.now() - since > WAIT_TOLD_MS)
    await tellNews(rec.leadId, `${rec.taskId}|unspent`, [`${LINE_PREFIX}${rec.branch} waits: there's a budget, and ${hand.name} can't add up what's been spent, so it can't tell whether there's room. It starts once it can`]);
  throw new Error("what's been spent isn't known yet");
}

/** One look at every task a lead started: called on each lead runner tick. */
export function followStarts() {
  const s = getState();
  for (const rec of leadActs().tasks) {
    if (rec.told) continue;
    // One restarted since: what it asked for goes on, and the one there now hears of it.
    const now = s.agents[rec.leadId]?.archived ? allCards()[rec.projectId]?.lead?.agentId : rec.leadId;
    const teller = now && !s.agents[now]?.archived ? now : null;
    if (rec.host === HOST) noteOwn(rec);
    else if (batchTask(rec)) dropBatch(rec.batchId);
    const as = leadActs().tasks.find((t) => t.taskId === rec.taskId) ?? rec;
    if (teller && isMine(teller)) once(rec.taskId, () => tellStart(as, teller));
    // Kept a day for the lead that's started next: between a restart's two
    // threads there's none. Then there's nobody to tell any more.
    else if (!teller && (as.agentId || as.failed !== undefined) && Date.now() - (as.mod ?? as.at) > QUEUED_MS) patchTask(rec.taskId, { told: true });
  }
}

/** How its launch went, by this copy's Dispatch. */
function noteOwn(rec: LeadTask) {
  if (rec.agentId || rec.failed !== undefined) return;
  const task = batchTask(rec);
  const p: Partial<LeadTask> | null = !task
    ? { failed: "it was taken off the Dispatch board" }
    : task.state === "failed" || task.state === "cancelled"
      ? { failed: task.state === "cancelled" ? CANCELLED_START : task.note ?? "its launch failed" }
      : task.state === "launched" && task.agentId
        ? { agentId: task.agentId }
        : null;
  if (!p) return;
  patchTask(rec.taskId, p);
  void syncActs(rec.leadId).catch(() => {});
}

/** `teller`: who hears of it. What's claimed is claimed by the lead that asked,
 *  so every copy asks in the one place. */
async function tellStart(rec: LeadTask, teller: string) {
  const { taskId, leadId } = rec;
  const say = async (r: Report | string, p: Partial<LeadTask>) => {
    const line = typeof r === "string" ? r : reportLine(r);
    // Its START is news to act on only when it didn't work: a thread that's
    // up is on the desk, and goes with the next thing the lead is sent.
    if (!(await tellNews(teller, `${taskId}|start`, [line], typeof r !== "string" && r.kind === "started"))) return;
    patchTask(taskId, { ...p, told: true, brief: undefined });
    noteDid(teller, [line]);
    await syncActs(leadId);
  };
  const refused = (reason: string): Report => ({ kind: "refused", action: { kind: "start", branch: rec.branch, brief: "" }, reason });
  if (rec.agentId) {
    const agent = getState().agents[rec.agentId];
    // The branch it got: a name already taken gets a suffix.
    const branch = (agent && getState().worktrees[agent.worktree_id]?.branch) || rec.branch;
    return say({ kind: "started", branch, agentId: rec.agentId }, { branch });
  }
  if (rec.failed !== undefined) return say(refused(rec.failed), {});
  if (rec.host === HOST || rec.host === undefined) return;
  if (canTakeOver(rec, HOST)) {
    if (!(await syncActs(leadId, (s) => takeOver(s, taskId, HOST)))) return;
    const batch = newTaskBatch({ text: rec.brief!, projectId: rec.projectId, branch: rec.branch, report: true, origin: byLead(leadId) }, allCards(), rec.batchId);
    batch.tasks[0].id = taskId;
    addBatch(batch);
    return void (await import("./batchRunner")).kickBatches();
  }
  // Another copy began it and hasn't said how it went: its thread may be there.
  if (!rec.launching || Math.abs(Date.now() - (rec.mod ?? rec.at)) < STARTING_MS) return;
  const s = getState();
  const found = Object.values(s.agents).find((a) => a.id !== leadId && s.worktrees[a.worktree_id]?.project_id === rec.projectId && s.worktrees[a.worktree_id]?.branch === rec.branch);
  if (found) {
    updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.taskId === taskId ? { ...t, agentId: found.id } : t)) }));
    return;
  }
  return say(`${LINE_PREFIX}Observatory quit while starting ${rec.branch}, and its thread isn't there, so it won't start it again. Check, and write it again if it still holds`, {});
}
