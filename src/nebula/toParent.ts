// Whose news a thread's is (S189). What a thread started by another agent or
// a lead finishes with goes to the thread that started it, its parent, and
// isn't yours to read: no row, unread mark, count, badge or push. It's yours
// after all when only you can act (a prompt, a question in its reply), when
// its parent is gone or never picked it up, and when you started the thread
// or wrote to it. The one rule for the desktop, the phone and the pushes of
// `observatory serve` (iconCount.ts); who started a thread is each machine's
// to say (origins.rs). Pure, so its tests run under Node.
import type { AgentStatus } from "./types";
import { isAnswering, isReview, wroteTo, type WorkThread } from "./workItems.ts";

/** Who started a thread, and whether you've written to it since. */
export interface StartedFrom {
  by: string;
  yours: boolean;
}
/** By thread id, those another agent started, as its machine says. */
export type Origins = Readonly<Record<string, StartedFrom>>;

/** What of it went to its parent: a review, other work, or the answer to
 *  another thread's question or a check-in, in a thread of yours. */
export type Gave = "review" | "work" | "answer";
export type Given = ReadonlyMap<string, Gave>;
export const NOTHING_GIVEN: Given = new Map();

export interface ParentFacts {
  worktrees: Readonly<Record<string, { is_main: boolean } | undefined>>;
  from?: Origins;
  /** What an app's own record says of who started one (lineage.ts). */
  record?: (id: string) => { by: string | null; yours: boolean } | null;
  /** Its last reply asks you to decide something. */
  asks?: (id: string) => boolean;
  /** Its last reply says something's left to do (🟠, 🔴). */
  leftOpen?: (id: string) => boolean;
  /** You had read it when its turn began. */
  read?: (id: string) => boolean;
  now: number;
}

/** How long an idle parent has to pick up a failure, and work left open. */
export const FAILED_MS = 10 * 60_000;
export const LEFT_MS = 30 * 60_000;

const AT_WORK: AgentStatus[] = ["running", "needs_feedback", "fresh"];

/** The threads whose news went to another agent, and when the next one of
 *  them becomes yours if its parent doesn't stir (null: none will). */
export function givenToParents(threads: readonly WorkThread[], f: ParentFacts): { given: Given; next: number | null } {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const given = new Map<string, Gave>();
  let next: number | null = null;
  /** The last thread to stir of those at the work on a branch. */
  const worker = (tree: string, not: string) =>
    f.worktrees[tree]?.is_main === false
      ? (threads.filter((t) => t.worktree_id === tree && t.id !== not && !t.archived && !isReview(t)).sort((a, b) => b.status_changed_at - a.status_changed_at)[0] ?? null)
      : null;
  for (const t of threads) {
    if (t.archived || (t.status !== "finished" && t.status !== "terminated")) continue;
    if (t.status === "finished" && f.read?.(t.id) && isAnswering(t)) {
      given.set(t.id, "answer");
      continue;
    }
    const said = f.from?.[t.id];
    const kept = f.record?.(t.id);
    if (said ? said.yours : kept?.yours || wroteTo(t)) continue;
    const by = said?.by ?? kept?.by ?? null;
    const review = isReview(t);
    // With no record of who started a review, whoever works on its branch.
    const parent = by ? (byId.get(by) ?? null) : review ? worker(t.worktree_id, t.id) : null;
    if (!parent) continue;
    // A review's questions are its parent's too.
    if (t.status === "finished" && !review && f.asks?.(t.id)) continue;
    const gave = review ? "review" : "work";
    if (AT_WORK.includes(parent.status) || parent.status_changed_at >= t.status_changed_at) {
      if (!parent.archived || parent.status_changed_at >= t.status_changed_at) given.set(t.id, gave);
      continue;
    }
    if (parent.archived || parent.status === "terminated") continue;
    const wait = t.status === "terminated" ? FAILED_MS : f.leftOpen?.(t.id) ? LEFT_MS : null;
    const until = wait === null ? null : t.status_changed_at + wait;
    if (until !== null && f.now >= until) continue;
    given.set(t.id, gave);
    if (until !== null && (next === null || until < next)) next = until;
  }
  return { given, next };
}

/** A thread as the lists show it: with nothing in it for you to read once
 *  its news went to its parent. */
export const asShown = <T extends { id: string; unseen: boolean }>(t: T, given: Given | undefined): T => (t.unseen && given?.has(t.id) ? { ...t, unseen: false } : t);
