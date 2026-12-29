// Only the review form writes these choices. In particular, a router's
// suggested project is not permission to switch a task's provider.
import { shorterFirst } from "./turnForecast.ts";
import type { BatchTask } from "./batch";
import type { AgentKind } from "./types";
import { sections, STALE_MS, providerName, resetDuration, type LimitsReport } from "./planLimits.ts";

export type Provider = "claude" | "codex";
export interface Policy {
  learn?: boolean;
  verified?: boolean;
  priority?: "first" | "normal" | "background";
  provider?: Provider | "either" | "pi" | "open_code";
  reserve?: number;
  after?: string;
  startAt?: number;
  heavy?: boolean;
  gpuGB?: number;
  independent?: boolean;
}

export interface Conditions {
  report: LimitsReport | null;
  enabled: AgentKind[];
  awayUntil: number;
  /** Launches on this machine's own plans (startsOf). */
  started?: Start[];
  verified?: ReadonlySet<string>;
}

export interface Start {
  kind: AgentKind;
  at: number;
}

/** A launch takes a while to show in a plan's reading. Until then "either"
 *  counts it as this many points, so one reading can't send a whole batch to
 *  one plan. Adaptive routing also counts these against its reserve. */
const START_POINTS = 5;
const START_MS = 15 * 60_000;

/** The launches providerPick chose an agent for. */
export const startsOf = (tasks: BatchTask[]): Start[] =>
  tasks.flatMap((t) => t.routedKind && (t.state === "launching" || t.state === "launched")
    ? [{ kind: t.routedKind, at: t.launchedAt ?? t.launchingAt ?? 0 }] : []);

export function remaining(report: LimitsReport | null, kind: Provider, now: number) {
  const p = report?.providers.find((x) => x.provider === kind);
  if (!p || p.status !== "ok" || !p.updatedAt || p.updatedAt > now || now - p.updatedAt >= STALE_MS) return null;
  const windows = sections(p).filter((x) => x.key !== "fable");
  if (!windows.length || windows.some(({ window: w }) =>
    !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || (w.resetsAt != null && w.resetsAt <= now))) return null;
  const { title, window } = windows.sort((a, b) => b.window.usedPercent - a.window.usedPercent ||
    (b.window.resetsAt ?? Infinity) - (a.window.resetsAt ?? Infinity))[0];
  const left = Math.max(0, 100 - window.usedPercent);
  const reset = window.resetsAt ? " · resets in " + resetDuration(window.resetsAt - now) : "";
  return { left, readAt: p.updatedAt, label: title + " · " + (left > 0 && left < 1 ? "<1" : Math.floor(left)) + "% left" + reset };
}

export function providerPick(policy: Policy, env: Conditions, now: number): { kind?: AgentKind; why?: string } {
  if (!policy.provider) return {};
  if (policy.provider === "pi" || policy.provider === "open_code")
    return env.enabled.includes(policy.provider) ? { kind: policy.provider } : { why: "the selected agent is disabled" };
  const allowed: Provider[] = policy.provider === "either" ? ["claude", "codex"] : [policy.provider];
  const options = allowed.filter((k) => env.enabled.includes(k));
  if (!options.length) return { why: "check enabled agents in Settings" };
  const reasons = [];
  let best: Provider | undefined;
  let most = -Infinity;
  for (const k of options) {
    const room = remaining(env.report, k, now);
    // Adaptive routing holds projected consumption back too.
    if (room && room.left > (policy.reserve ?? 0)) {
      const since = Math.min(room.readAt, now - START_MS);
      const starts = env.started?.filter((s) => s.kind === k && s.at > since).length ?? 0;
      const score = room.left - starts * START_POINTS;
      if (policy.learn && score <= (policy.reserve ?? 0)) {
        reasons.push(providerName(k) + " · holding room for recent starts");
        continue;
      }
      if (score > most) {
        most = score;
        best = k;
      }
    }
    reasons.push(providerName(k) + " " + (room?.label ?? "needs fresh limits"));
  }
  return best ? { kind: best } : { why: reasons.join(" · ") + (policy.reserve ? " · keep " + policy.reserve + "% free" : "") };
}

export function localChoice(t: BatchTask): boolean {
  return t.target === "project" && !!t.projectId && t.mode !== "existing_chat" && !t.kind && !t.launch && !t.origin;
}

/** Withdrawn from the queue, or cancelled at its plan: it can't be checked off. */
export const withdrawn = (t: BatchTask) => !t.done && (t.state === "cancelled" || !!t.cancelled);

/** Whether `t` waits for a task that will never be checked off. */
export function deadEnd(t: BatchTask, tasks: BatchTask[]): boolean {
  if (!t.policy?.after) return false;
  const prev = tasks.find((x) => x.id === t.policy!.after);
  return !prev || withdrawn(prev);
}

export function schedule(tasks: BatchTask[], env: Conditions, now: number) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const unlocks = new Map<string, number>();
  const blocked = new Map<string, string>();
  for (const t of tasks) {
    const p = t.policy;
    if (!p || t.state !== "pending") continue;
    const prev = p.after && byId.get(p.after);
    if (p.after && (!prev || (p.verified ? !env.verified?.has(prev.id) || withdrawn(prev) : !prev.done))) {
      const gone = !!prev && withdrawn(prev);
      if (!gone) unlocks.set(p.after, (unlocks.get(p.after) ?? 0) + 1);
      blocked.set(t.id, !prev ? "the prerequisite is missing"
        : gone ? "“" + prev.text.slice(0, 60) + "” was cancelled, so clear the dependency to start this"
        : p.verified ? (prev.checkIssue ?? "Waiting for verified merge") + " · “" + prev.text.slice(0, 60) + "”"
        : "check off “" + prev.text.slice(0, 60) + "” first");
    } else if (p.startAt && p.startAt > now) {
      blocked.set(t.id, "scheduled for " + new Date(p.startAt).toLocaleString());
    } else if (env.awayUntil > now && !p.independent) {
      blocked.set(t.id, "back at " + new Date(env.awayUntil).toLocaleString());
    } else if (p.provider && localChoice(t)) {
      const { why } = providerPick(p, env, now);
      if (why) blocked.set(t.id, why);
    }
  }
  function rank(t: BatchTask) {
    return t.policy?.priority === "first" ? 2 : t.policy?.priority === "background" ? 0 : 1;
  }
  const ordered = [...tasks].sort((a, b) => rank(b) - rank(a) || (unlocks.get(b.id) ?? 0) - (unlocks.get(a.id) ?? 0));
  shorterFirst(ordered, unlocks, now);
  return { ordered, blocked, unlocks };
}
