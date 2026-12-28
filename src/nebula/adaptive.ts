// All observations belong to the local Dispatch history. Never score an
// agent's own assertion of success or attribute infrastructure errors to it.
import { taskFamily } from "./turnForecast.ts";
import type { BatchTask } from "./batch";
import type { Agent, AgentKind } from "./types";
import type { PlanTask } from "./router";
import type { ModelOption } from "./modelCatalog";
import type { GitState } from "./git";
import type { PrState } from "./prs";
import { providerPick, remaining, type Conditions, type Provider } from "./dispatchPolicy.ts";
import { medianMinutes } from "./dispatchHistory.ts";
import { sections } from "./planLimits.ts";

export interface Receipt {
  planId?: string;
  firstFinish?: number;
  createdBranch?: string;
  observed?: { kind: AgentKind; model: string };
  routeReason?: string;
  proof?: { at: number; pr: number; head: string; branch: string };
  checkIssue?: string;
}

type Task = Pick<PlanTask, "text" | "projectId" | "policy">;
type Catalog = (kind: Provider) => ModelOption[];
export function recommend(task: Task, history: BatchTask[], agents: Record<string, Agent>, env: Conditions, catalog: Catalog, now: number) {
  const policy = task.policy ?? {};
  const pick = providerPick(policy, env, now);
  const family = taskFamily(task.text);
  const groups = new Map<string, { kind: Provider; model: string; n: number; ok: number; times: number[] }>();
  for (const t of history) {
    if (!t.launchedAt || now - t.launchedAt > 90 * 86400_000 || t.launchedAt > now || t.cancelled ||
        t.mode === "existing_chat" || task.projectId !== t.projectId || taskFamily(t.text) !== family) continue;
    const a = t.agentId ? agents[t.agentId] : undefined;
    const observed = t.observed ?? a;
    if (!observed?.model || (observed.kind !== "claude" && observed.kind !== "codex")) continue;
    const { kind } = observed;
    const option = catalog(kind).find(o => !o.older && !/fable/i.test(o.id) &&
      (o.id === observed.model || o.resolved === observed.model));
    if (!option) continue;
    const model = option.id;
    const end = t.proof?.at ?? (t.done && t.checkedAt);
    if (end && (end < t.launchedAt || end > now)) continue;
    if (!end && (a?.status !== "terminated" || a.archived)) continue;
    const key = kind + "/" + model;
    const group = groups.get(key) ?? { kind, model, n: 0, ok: 0, times: [] as number[] };
    group.n++;
    if (end) {
      group.ok++;
      group.times.push(end - t.launchedAt);
    }
    groups.set(key, group);
  }
  const samples = [...groups.values()];
  const times = samples.flatMap(x => x.times);
  const duration = times.length >= 5 ? " · median to check-off or merge " + medianMinutes(times) + " min (" + times.length + ")" : "";
  const fallback = { ...pick, model: undefined, reason: "By available capacity · " + family + duration };
  if (!policy.learn || !pick.kind || policy.provider !== "either") return fallback;
  const candidates = samples.flatMap(g => {
    if (g.n < 5 || !providerPick({ ...policy, provider: g.kind }, env, now).kind) return [];
    return [{ ...g, id: g.model, rate: g.ok / g.n }];
  }).sort((a, b) => b.rate - a.rate);
  const [best, next] = candidates;
  if (!next || best.rate - next.rate < 0.15) return { ...fallback, reason: fallback.reason + " · no clear model lead yet" };
  return { kind: best.kind, model: best.id, why: undefined,
    reason: best.id + " · " + family + " · " + best.ok + "/" + best.n + " checked or merged vs " + next.id + " " + next.ok + "/" + next.n + duration };
}

// Earliest *possible* plan opening, across every blocking window. A forecast
// never substitutes for a fresh reading or for a hardware or budget check.
export function opening(task: Task, env: Conditions, now: number) {
  const p = task.policy;
  if (!p?.provider || p.provider === "pi" || p.provider === "open_code") return;
  const kinds: Provider[] = p.provider === "either" ? ["codex", "claude"] : [p.provider];
  const openings = kinds.flatMap(kind => {
    if (!env.enabled.includes(kind) || !remaining(env.report, kind, now)) return [];
    const windows = sections(env.report!.providers.find(x => x.provider === kind)!)
      .filter(x => x.key !== "fable" && 100 - x.window.usedPercent <= (p.reserve ?? 0));
    if (windows.some(x => !x.window.resetsAt)) return [];
    return [{ kind, at: Math.max(now, p.startAt ?? 0, p.independent ? 0 : env.awayUntil, ...windows.map(x => x.window.resetsAt!)) }];
  });
  return openings.sort((a, b) => a.at - b.at)[0];
}

export function verifyMerge(t: BatchTask, branch: string, git: GitState, read: PrState, now: number): Pick<Receipt, "proof" | "checkIssue"> {
  const issue = (checkIssue: string) => ({ checkIssue });
  if (!t.createdWorktreeId || t.createdBranch !== branch || !t.launchedAt || !branch || "error" in git || git.branch !== branch || !git.head ||
      !git.lastCommit || git.lastCommit.time * 1000 < t.launchedAt || git.lastCommit.time * 1000 > now)
    return issue("Need a new commit on the task branch");
  if (git.ahead || git.behind || git.staged || git.unstaged || git.untracked || git.conflicted) return issue("Checkout has unsynced changes");
  if (read.kind !== "found" || read.at < t.launchedAt || read.at > now || now - read.at > 90_000)
    return issue("Need a fresh pull request reading");
  const pr = read.pr;
  if (pr.fork !== false || pr.head !== branch || pr.headOid !== git.head || !pr.number || pr.conflicts)
    return issue("Pull request does not match the clean task branch");
  if (pr.checks === "failing") return issue("Failed checks · " + pr.failing.join(", "));
  if (pr.state === "closed") return issue("Closed without merging");
  if (pr.state !== "merged") return issue("Waiting for merge");
  if (pr.checks !== "passing" || !pr.successfulCheck) return issue("Need successful checks on the merged commit");
  return { proof: { at: now, pr: pr.number, head: git.head, branch } };
}
