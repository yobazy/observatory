// Old worktrees cleaning themselves up: a policy in Settings says which go
// (merged, or idle for some days), and every protection says which stay (a
// live thread, recent work, uncommitted or unpushed changes, a pin, files git
// ignores like a .env). Before the first automatic run you see the list and
// OK it, as parking does; after that, due worktrees go on the PR poll's
// schedule. This is the pure part; cleanupRunner.ts runs it, and cleanup.rs
// does the last path and git checks before nebula removes anything.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/workspace-cleanup/workspace-cleanup-policy.ts
import type { State } from "./store";
import type { GitState } from "./git";

export type KeepWhen = "uncommitted" | "any-local-files";

export interface CleanupPolicy {
  /** Off unless turned on. */
  on?: boolean;
  /** Remove a worktree whose PR merged at the commit checked out. On by default once the policy is on. */
  merged?: boolean;
  /** Remove a worktree with nothing to lose that nobody has touched for
   *  this many days; null or unset: never on age alone. */
  idleDays?: number | null;
  /** `any-local-files` (the default) also keeps files git ignores. */
  keepWhen?: KeepWhen;
  /** You OK'd the first list: later ones go on their own. */
  confirmed?: boolean;
}

/** Work this recent keeps a worktree whatever the rules say. */
export const GRACE_MS = 60 * 60_000;
export const DAY_MS = 24 * 60 * 60_000;

export type Reason = "merged" | "idle";

export interface Verdict {
  worktreeId: string;
  branch: string;
  /** Why it would go, when it would. */
  reason: Reason | null;
  /** Why it stays, when it would otherwise go; null when it may go. */
  keep: string | null;
  /** The commit it was judged at: cleanup.rs refuses if HEAD moved since. */
  head?: string | null;
}

export type PolicyState = Pick<State, "loaded" | "worktrees" | "agents" | "git" | "prs"> & {
  pinned?: Record<string, string[]>;
};

const LIVE = new Set(["fresh", "running", "needs_feedback"]);

/** When the worktree was last touched: its threads' last status change and
 *  its last commit, in ms. */
export function lastActivity(s: PolicyState, worktreeId: string, g: GitState | undefined): number {
  let at = 0;
  for (const a of Object.values(s.agents)) if (a.worktree_id === worktreeId) at = Math.max(at, a.status_changed_at);
  if (g && !("error" in g) && g.lastCommit) at = Math.max(at, g.lastCommit.time * 1000);
  return at;
}

/** Each of the project's worktrees the policy would remove, why, and what
 *  keeps it, before cleanup.rs's last checks. Main checkouts and ones no
 *  rule matches aren't listed. */
export function evaluate(s: PolicyState, policy: CleanupPolicy, now: number): Verdict[] {
  if (!s.loaded) return [];
  const out: Verdict[] = [];
  for (const wt of Object.values(s.worktrees)) {
    if (wt.is_main) continue;
    const g = s.git[wt.id];
    const pr = s.prs[wt.id];
    const status = g && !("error" in g) ? g : null;
    const merged =
      policy.merged !== false &&
      pr?.kind === "found" &&
      pr.pr.state === "merged" &&
      !!status?.head &&
      (status.head === pr.pr.headOid || status.head === pr.pr.rebasedHead);
    const last = lastActivity(s, wt.id, g);
    const idle = !!policy.idleDays && policy.idleDays > 0 && now - last >= policy.idleDays * DAY_MS;
    const reason: Reason | null = merged ? "merged" : idle ? "idle" : null;
    if (!reason) continue;
    const v = (keep: string | null) => out.push({ worktreeId: wt.id, branch: wt.branch, reason, keep, head: status?.head ?? null });
    const threads = Object.values(s.agents).filter((a) => a.worktree_id === wt.id && !a.archived);
    if (threads.some((a) => LIVE.has(a.status) || a.alive)) {
      v("a thread there is still open");
      continue;
    }
    if (now - last < GRACE_MS) {
      v("it was worked on in the last hour");
      continue;
    }
    if (threads.some((a) => s.pinned?.[wt.id]?.includes(a.id))) {
      v("a thread there is pinned");
      continue;
    }
    if (!status) {
      v(g && "error" in g ? `git couldn't read it: ${g.error}` : "its git state isn't known yet");
      continue;
    }
    // New files aren't counted here: the app's own (.claude/settings.local.json,
    // .observatory/) are in every worktree, and cleanup.rs asks git which are yours.
    if (status.staged + status.unstaged + status.conflicted > 0) {
      v("it has uncommitted changes");
      continue;
    }
    // Commits nothing else has: ahead of its upstream, or never pushed and
    // ahead of the main branch, unless the PR merged exactly this.
    if (!merged && (status.ahead > 0 || (!status.upstream && (status.baseAhead ?? 1) > 0))) {
      v("it has commits that aren't pushed or merged");
      continue;
    }
    v(null);
  }
  return out.sort((a, b) => a.branch.localeCompare(b.branch));
}

/** The folder a project's worktrees live in, for cleanup.rs's guard: the
 *  deepest folder holding all of its linked worktrees (their parent when
 *  there's one). */
export function worktreeRoot(paths: string[]): string | null {
  const parents = paths.map((p) => p.replace(/\/+$/, "").split("/").slice(0, -1));
  if (!parents.length) return null;
  const common: string[] = [];
  for (let i = 0; ; i++) {
    const part = parents[0][i];
    if (part === undefined || !parents.every((p) => p[i] === part)) break;
    common.push(part);
  }
  return common.join("/") || null;
}

/** A verdict in words for the dry-run list. */
export function verdictText(v: Verdict): string {
  const why = v.reason === "merged" ? "its PR merged" : "nobody has touched it for a while";
  return v.keep ? `Stays: ${v.keep}` : `Goes: ${why}`;
}

/** Whether the policy may remove anything without you: on, and the first
 *  list OK'd. */
export const runsAlone = (p: CleanupPolicy | undefined) => p?.on === true && p.confirmed === true;
