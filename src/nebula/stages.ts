// Stages (S92): every agent branch across projects on one board, in a column
// for where it is: a thread working, a thread needing you, its PR in review,
// ready to merge, merged, or gone quiet. The pure part: which column a branch
// goes in, the card it shows and the order; Stages.tsx draws it. Kept free of
// the app so its tests run under plain Node.
//
// From Orca's workspace views grouped by PR state (MIT, Copyright (c) 2026
// Lovecast Inc.): src/shared/workspace-view/workspace-pr-groups.ts.
import type { AgentStatus } from "./types";
import type { PullRequest } from "./prFold.ts";

export type Stage = "working" | "needs" | "review" | "ready" | "merged" | "quiet";

export const STAGES: { id: Stage; label: string; hint: string }[] = [
  { id: "working", label: "Working", hint: "A thread is on it, or it's under way with no PR yet" },
  { id: "needs", label: "Needs you", hint: "A thread waiting on you, or finished and not read" },
  { id: "review", label: "In review", hint: "PR open: checks running or failing, changes asked, or not reviewed yet" },
  { id: "ready", label: "Ready", hint: "PR approved, or its checks green with no changes asked" },
  { id: "merged", label: "Merged", hint: "PR merged or closed: ready to clean up" },
  { id: "quiet", label: "Quiet", hint: "Nothing has happened here for the stale days set in Settings › Dispatch" },
];

/** A thread on a branch, as the board reads it. */
export interface StageThread {
  id: string;
  worktree_id: string;
  name: string;
  status: AgentStatus;
  unseen: boolean;
  archived: boolean;
  /** Its last change, ms. */
  status_changed_at: number;
  /** Its tags (threadtags.ts). */
  tags?: string[];
}

export interface StageWorktree {
  id: string;
  project_id: string;
  branch: string;
  is_main: boolean;
}

/** What the board shows of a PR. */
export type StagePr = Pick<PullRequest, "number" | "url" | "title" | "state" | "checks" | "review" | "conflicts">;

export interface StageInput {
  worktrees: StageWorktree[];
  /** Every thread but the leads' (store.ts threadAgents). */
  threads: StageThread[];
  /** The PR on each branch, by worktree id: found, or nothing to show. */
  prs: Record<string, StagePr | null | undefined>;
  /** Each branch's last commit, ms, by worktree id. */
  lastCommit: Record<string, number | undefined>;
  /** Threads stopped at a usage limit (limits.ts): waiting on you. */
  held?: ReadonlySet<string>;
  /** Threads back at their prompt the daemon still calls running (stallWatch.ts): finished. */
  stalled?: ReadonlySet<string>;
  /** The project a branch is listed under, when it isn't its own (another machine's twin). */
  listedAs?: (projectId: string) => string;
  /** Quiet after this long with nothing happening (triage.ts staleMs). */
  staleMs: number;
  now: number;
}

export interface StageCard {
  worktree: string;
  project: string;
  branch: string;
  stage: Stage;
  /** The thread the card speaks for: the most urgent one, else the latest. */
  thread: StageThread | null;
  /** Open threads on the branch. */
  threads: number;
  pr: StagePr | null;
  /** The last thing that happened here (a thread's change, a commit), ms. */
  since: number;
  /** In Working with no thread running: under way, but nobody's on it now. */
  idle: boolean;
  tags: string[];
}

/** A thread's status as the board takes it: held ones wait on you, stalled ones have finished. */
function statusOf(t: StageThread, i: StageInput): AgentStatus {
  if (i.held?.has(t.id)) return "needs_feedback";
  if (i.stalled?.has(t.id) && t.status === "running") return "finished";
  return t.status;
}

const needsYou = (status: AgentStatus, t: StageThread) => status === "needs_feedback" || (status === "finished" && t.unseen);

/** Lower is more urgent: waiting on you, finished unread, working, the rest. */
function urgencyOf(status: AgentStatus, t: StageThread): number {
  if (status === "needs_feedback") return 0;
  if (status === "finished" && t.unseen) return 1;
  if (status === "running") return 2;
  return 3;
}

/** Where an open PR stands: ready once approved or green, with nothing
 *  failing, running, conflicting or asked to change; in review otherwise. */
function prStage(pr: StagePr): "review" | "ready" {
  if (pr.state === "draft" || pr.checks === "failing" || pr.checks === "pending" || pr.conflicts || pr.review === "changes") return "review";
  return pr.review === "approved" || pr.checks === "passing" ? "ready" : "review";
}

/** One card per branch that isn't a main checkout. The column, most urgent
 *  first: a thread waiting on you or finished unread; a thread working; the
 *  PR merged or closed; the PR ready; nothing for the stale days; the PR in
 *  review; else under way with no PR. */
export function stageCards(i: StageInput): StageCard[] {
  const byWorktree = new Map<string, StageThread[]>();
  for (const t of i.threads) {
    if (t.archived) continue;
    const list = byWorktree.get(t.worktree_id);
    if (list) list.push(t);
    else byWorktree.set(t.worktree_id, [t]);
  }
  return i.worktrees
    .filter((wt) => !wt.is_main)
    .map((wt) => {
      const threads = (byWorktree.get(wt.id) ?? [])
        .map((t) => ({ t, status: statusOf(t, i) }))
        .sort((a, b) => urgencyOf(a.status, a.t) - urgencyOf(b.status, b.t) || b.t.status_changed_at - a.t.status_changed_at);
      const top = threads[0];
      const pr = i.prs[wt.id] ?? null;
      const since = Math.max(i.lastCommit[wt.id] ?? 0, ...threads.map(({ t }) => t.status_changed_at));
      const quiet = since > 0 && i.now - since >= i.staleMs;
      let stage: Stage;
      if (top && needsYou(top.status, top.t)) stage = "needs";
      else if (top?.status === "running") stage = "working";
      else if (pr && (pr.state === "merged" || pr.state === "closed")) stage = "merged";
      else if (pr && prStage(pr) === "ready") stage = "ready";
      else if (quiet) stage = "quiet";
      else if (pr) stage = "review";
      else stage = "working";
      const tags = [...new Set(threads.flatMap(({ t }) => t.tags ?? []))];
      return {
        worktree: wt.id,
        project: i.listedAs ? i.listedAs(wt.project_id) : wt.project_id,
        branch: wt.branch,
        stage,
        thread: top?.t ?? null,
        threads: threads.length,
        pr,
        since,
        idle: stage === "working" && top?.status !== "running",
        tags,
      };
    });
}

/** What the board is narrowed to: a project id and a tag, or neither. */
export interface StageFilter {
  project?: string | null;
  tag?: string | null;
}

export function filterCards(cards: StageCard[], f: StageFilter): StageCard[] {
  return cards.filter((c) => (!f.project || c.project === f.project) && (!f.tag || c.tags.includes(f.tag)));
}

/** The cards by column, in order: what needs you longest-waiting first, every
 *  other column the latest first, so the top of each is what just moved. */
export function columns(cards: StageCard[]): Record<Stage, StageCard[]> {
  const out = Object.fromEntries(STAGES.map((s) => [s.id, [] as StageCard[]])) as Record<Stage, StageCard[]>;
  for (const c of cards) out[c.stage].push(c);
  for (const s of STAGES) {
    const oldestFirst = s.id === "needs";
    out[s.id].sort((a, b) => (oldestFirst ? a.since - b.since : b.since - a.since) || a.branch.localeCompare(b.branch));
  }
  return out;
}

/** Every tag on a card, A to Z, for the filter. */
export function tagsOn(cards: StageCard[]): string[] {
  return [...new Set(cards.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b));
}

/** A PR's one word that matters, for its card: "checks failing", "approved". */
export function prWord(pr: StagePr): string {
  if (pr.state !== "open") return pr.state;
  if (pr.conflicts) return "conflicts";
  if (pr.checks === "failing") return "checks failing";
  if (pr.review === "changes") return "changes asked";
  if (pr.checks === "pending") return "checks running";
  if (pr.review === "approved") return "approved";
  return pr.checks === "passing" ? "checks pass" : "awaiting review";
}

/** The PR's tone on a card: red when something's wrong, green when ready, purple once merged. */
export function prTone(pr: StagePr): string {
  if (pr.state === "merged") return "merged";
  if (pr.state === "closed" || pr.state === "draft") return "idle";
  if (pr.conflicts || pr.checks === "failing" || pr.review === "changes") return "error";
  if (pr.checks === "pending") return "running";
  return pr.review === "approved" || pr.checks === "passing" ? "done" : "idle";
}
