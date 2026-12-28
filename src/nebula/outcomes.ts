import { checked, verifiedNow } from "./dispatchConditions";
import { verifyMerge, type Receipt } from "./adaptive";
import { allBatches, updateTask, type BatchTask } from "./batch";
import { fetchStatus } from "./git";
import { lookup } from "./prs";
import { getState } from "./store";

const busy = new Set<string>();
const next = new Map<string, number>();

function checkout(t: BatchTask) {
  const s = getState();
  const a = t.agentId && s.agents[t.agentId];
  const wt = t.createdWorktreeId && s.worktrees[t.createdWorktreeId];
  if (!a || !wt || wt.is_main || wt.branch !== t.createdBranch || wt.project_id !== t.projectId || s.machineOf[wt.project_id] ||
      a.worktree_id !== wt.id || t.cancelled || t.state !== "launched" || a.status !== "finished" || s.queue[a.id]?.length) return;
  return wt;
}

async function read(t: BatchTask): Promise<Pick<Receipt, "proof" | "checkIssue">> {
  const wt = checkout(t);
  if (!wt) return { checkIssue: "Need a finished task in its own local worktree" };
  const pr = await lookup(wt);
  const git = await fetchStatus(wt);
  const current = checkout(t);
  if (current?.branch !== wt.branch || current.path !== wt.path) return { checkIssue: "Checkout changed during verification" };
  return verifyMerge(t, wt.branch, git, pr, Date.now());
}

export async function confirmDependency(batch: string, task: BatchTask) {
  const after = task.policy?.after;
  if (!after || !task.policy?.verified) return true;
  const previous = () => allBatches().find(b => b.id === batch)?.tasks.find(t => t.id === after);
  const prev = previous();
  if (!prev || !verifiedNow().has(after)) return false;
  const result = await read(prev);
  if (result.proof && result.proof.head === prev.proof?.head && previous() === prev && checkout(prev)) return true;
  checked.delete(after);
  next.delete(after);
  return false;
}

export function observeOutcomes() {
  const s = getState();
  const now = Date.now();
  for (const batch of allBatches()) {
    if (batch.dismissed) continue;
    const gates = new Set(batch.tasks.flatMap(x => x.state === "pending" && x.policy?.verified && x.policy.after ? [x.policy.after] : []));
    for (const t of batch.tasks) {
      if (t.state !== "launched" || t.cancelled || !t.agentId) continue;
      const agent = s.agents[t.agentId];
      if (t.planId && !t.firstFinish && agent?.status === "finished" && !s.queue[agent.id]?.length && t.launchedAt &&
          agent.status_changed_at > t.launchedAt && agent.status_changed_at <= now && t.mode !== "existing_chat")
        updateTask(batch.id, t.id, { firstFinish: agent.status_changed_at });
      if (!t.observed && t.launchedAt && now - t.launchedAt < 60_000 && agent?.model && t.mode !== "existing_chat" && !s.machineOf[agent.id])
        updateTask(batch.id, t.id, { observed: { kind: agent.kind, model: agent.model } });
      // Keep following an explicit gate while it waits. For learning alone
      // use the normal PR poll as a hint, avoiding a second permanent poll.
      const hint = t.createdWorktreeId ? s.prs[t.createdWorktreeId] : undefined;
      if (!gates.has(t.id) && (!t.policy?.learn || t.proof || t.done || hint?.kind !== "found" || hint.pr.state !== "merged")) continue;
      if (!checkout(t)) {
        checked.delete(t.id);
        if (gates.has(t.id) && (!agent || agent.status === "finished" || agent.status === "terminated") && !t.checkIssue)
          updateTask(batch.id, t.id, { checkIssue: "Need a finished task in its own local worktree" });
        continue;
      }
      if (busy.size >= 2 || busy.has(t.id) || (next.get(t.id) ?? 0) > now) continue;
      busy.add(t.id);
      next.set(t.id, now + (gates.has(t.id) ? 60_000 : 300_000));
      void read(t).then(result => {
        const current = allBatches().find(b => b.id === batch.id)?.tasks.find(x => x.id === t.id);
        if (!current || !checkout(current) || current.agentId !== t.agentId) return;
        if (result.proof) {
          checked.set(t.id, result.proof.at);
          if (current.proof?.head !== result.proof.head || current.checkIssue)
            updateTask(batch.id, t.id, { proof: result.proof, checkIssue: undefined });
        } else {
          checked.delete(t.id);
          if (current.checkIssue !== result.checkIssue) updateTask(batch.id, t.id, { checkIssue: result.checkIssue });
        }
      }).catch(() => checked.delete(t.id)).finally(() => busy.delete(t.id));
    }
  }
}
