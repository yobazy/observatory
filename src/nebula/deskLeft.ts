// What a lead's desk shows beyond the work in hand (S149): a thread cut off
// mid-work, and the worktrees nobody is on, each with what's in it and the
// one thing to do about it. Both used to be a number behind "quiet
// branches". Only what the app knows is said: a worktree whose git state
// isn't in, or that git can't compare with main, stays in that number. Kept
// free of the app so its tests run under plain Node.
import { holdsPrWork } from "./autoclean.ts";
import { isDetached } from "./branches.ts";
import { copyName } from "./copyName.ts";
import { ulidMs } from "./codexSession.ts";
import type { GitState, GitStatus } from "./git";
import type { PrState } from "./prs";
import { branchLabel } from "./quietBranches.ts";
import { prWord } from "./stages.ts";
import type { AgentStatus } from "./types";
import type { WorkGroup } from "./workItems.ts";

/** What can be done about one: send the thread on, start a thread in the
 *  worktree, ask the lead to look into it, or remove it. */
export type Does = "carry on" | "start" | "ask" | "remove";

export interface LeftRow {
  key: string;
  lane: "stalled" | "left";
  worktree: string;
  /** The thread cut off there. */
  agent: string | null;
  title: string;
  /** What it left, in plain words. */
  why: string;
  does: Does | null;
  /** Why its machine keeps it, though its work has landed (S160). */
  stays?: string;
  /** When it was last touched, ms; 0 when that isn't known. */
  at: number;
}

export interface LeftThread {
  id: string;
  name: string;
  worktree_id: string;
  status: AgentStatus;
  archived: boolean;
  status_changed_at: number;
}

export interface LeftInput {
  worktrees: { id: string; branch: string; path: string; is_main: boolean }[];
  /** What a worktree on no branch is a copy of (copies.ts). */
  nameOf?: (wt: { id: string; branch: string; path: string }) => string;
  /** Every thread but the leads'. */
  threads: LeftThread[];
  git: Record<string, GitState | null | undefined>;
  prs: Record<string, PrState | undefined>;
  /** Worktrees the desk lists already: working, waiting, in review, ready. */
  shown: ReadonlySet<string>;
  /** Whether the machine a thread or worktree is on can be reached: one that
   *  can't shows its threads cut off, and they may be fine. */
  reachable: (id: string) => boolean;
  /** Why a worktree's own machine keeps it, when it has said. */
  kept?: (id: string) => string | null;
  now: number;
  /** Which threads are one piece of work (workItems.ts, S161). */
  groups?: ReadonlyMap<string, WorkGroup>;
}

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** A thread at work there or about to be; one that never started isn't, an hour on. */
export const live = (t: Pick<LeftThread, "status" | "status_changed_at">, now: number) => t.status === "running" || t.status === "needs_feedback" || (t.status === "fresh" && now - t.status_changed_at < HOUR);

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const changes = (g: GitStatus) => g.staged + g.unstaged + g.untracked + g.conflicted;
const known = (g: GitState | null | undefined): GitStatus | null => (g && !("error" in g) ? g : null);

/** Nothing in it that isn't in main or in what its PR merged. */
const landed = (g: GitStatus, pr: PrState | undefined) => g.baseAhead === 0 || (pr?.kind === "found" && pr.pr.state === "merged" && holdsPrWork(pr.pr, g.head));

/** Its PR merged everything that's in it, with nothing changed since: a
 *  thread cut off there had done what it was for. */
export function doneWith(git: GitState | null | undefined, pr: PrState | undefined): boolean {
  const g = known(git);
  return !!g && !changes(g) && pr?.kind === "found" && pr.pr.state === "merged" && landed(g, pr);
}

const openPr = (pr: PrState | undefined) => (pr?.kind === "found" && (pr.pr.state === "open" || pr.pr.state === "draft") ? pr.pr : null);

/** What a thread cut off mid-work left behind. */
export function stalledWhy(git: GitState | null | undefined, pr: PrState | undefined): string {
  if (git && "error" in git && git.missing) return "Cut off mid-work, and its folder is gone";
  const g = known(git);
  const of = openPr(pr);
  const left = [
    g && changes(g) ? `${some(changes(g), "file")} not committed` : "",
    of ? `#${of.number} ${prWord(of)}` : g && !changes(g) && g.baseAhead !== null ? (g.baseAhead ? `${some(g.baseAhead, "commit")} not in main` : "nothing committed") : "",
  ].filter(Boolean);
  return ["Cut off mid-work", ...left].join(", ");
}

/** What's in a worktree nobody is on, and what to do about it; null when
 *  that isn't known. Changes come first: they're lost with the worktree. */
function leftWhy(wt: { branch: string }, git: GitState | null | undefined, pr: PrState | undefined, nobody: string): { why: string; does: Does | null } | null {
  if (git && "error" in git) return git.missing ? { why: "Its folder is gone", does: null } : null;
  const g = known(git);
  if (!g) return null;
  if (changes(g)) return { why: `${some(changes(g), "file")} not committed, ${openPr(pr) ? `#${openPr(pr)!.number} ${prWord(openPr(pr)!)}` : nobody}`, does: "start" };
  const of = pr?.kind === "found" ? pr.pr : null;
  if (landed(g, pr)) {
    if (of?.state === "merged") return { why: `#${of.number} merged, nothing left in it`, does: "remove" };
    return { why: "Nothing in it that main doesn’t have", does: "remove" };
  }
  const going = openPr(pr);
  if (going) return { why: `#${going.number} ${prWord(going)}, ${nobody}`, does: "start" };
  if (g.baseAhead === null) return null;
  const ahead = `${some(g.baseAhead, "commit")} not in main`;
  // A squash merge leaves a branch's own commits out of main: the lead can
  // ask GitHub whether they landed.
  if (of?.state === "merged") return { why: `#${of.number} merged, but there are commits here it didn’t have`, does: "ask" };
  if (of?.state === "closed") return { why: `#${of.number} closed without merging, ${ahead}`, does: "ask" };
  if (isDetached(wt)) return { why: ahead, does: "ask" };
  // gh hasn't said whether it has one: don't say it hasn't.
  if (pr?.kind !== "none") return { why: ahead, does: "ask" };
  return { why: `${ahead}, no pull request`, does: "start" };
}

/** Whether a cut-off thread is what stopped its piece of work: nobody else in
 *  it is at work, no later review took its place, and, when the builder was
 *  cut off too, it's the builder that goes on. */
function speaksFor(t: LeftThread, open: LeftThread[], i: LeftInput): boolean {
  const g = i.groups?.get(t.id);
  if (!g) return true;
  const here = open.filter((o) => o.id === g.builder || g.reviewers.includes(o.id));
  if (here.some((o) => live(o, i.now))) return false;
  if (t.id === g.builder) return true;
  return g.reviewers.at(-1) === t.id && !here.some((o) => o.id === g.builder && o.status === "disconnected");
}

/** The stalled threads and left-over worktrees, the latest first. A thread
 *  you've been in today keeps its worktree out of Left over, and so does an
 *  hour of rest: the app's own clean up goes first. */
export function leftRows(i: LeftInput): LeftRow[] {
  const out: LeftRow[] = [];
  const open = i.threads.filter((t) => !t.archived);
  for (const wt of i.worktrees) {
    if (!i.reachable(wt.id)) continue;
    const threads = open.filter((t) => t.worktree_id === wt.id);
    const git = i.git[wt.id];
    const pr = i.prs[wt.id];
    const g = known(git);
    const done = !wt.is_main && doneWith(git, pr);
    const cut = done ? [] : threads.filter((t) => t.status === "disconnected" && speaksFor(t, open, i));
    for (const t of cut) {
      const g = i.groups?.get(t.id);
      const review = g?.reviewers.includes(t.id);
      const why = wt.is_main ? "Cut off mid-work" : stalledWhy(git, pr);
      out.push({ key: t.id, lane: "stalled", worktree: wt.id, agent: t.id, title: (review && i.threads.find((b) => b.id === g!.builder)?.name) || t.name, why: review ? why.replace("Cut off mid-work", "Its review was cut off") : why, does: git && "error" in git && git.missing ? null : "carry on", at: t.status_changed_at });
    }
    if (wt.is_main || cut.length || i.shown.has(wt.id) || threads.some((t) => live(t, i.now))) continue;
    const rested = Math.max(0, ...threads.map((t) => t.status_changed_at));
    const at = Math.max(rested, (g?.lastCommit?.time ?? 0) * 1000);
    if (i.now - Math.max(at, ulidMs(wt.id) ?? 0) < HOUR || (!done && i.now - rested < DAY)) continue;
    const left = leftWhy(wt, git, pr, !threads.length ? "no thread on it" : threads.every((t) => t.status === "finished") ? "its thread has finished" : threads.every((t) => t.status === "fresh") ? "its thread never started" : "its thread has stopped");
    const stays = left?.does === "remove" ? i.kept?.(wt.id) : null;
    if (left) out.push({ key: wt.id, lane: "left", worktree: wt.id, agent: null, title: isDetached(wt) ? (i.nameOf?.(wt) ?? copyName(wt)) : branchLabel(wt.branch), ...left, ...(stays ? { stays } : {}), at });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** How long a thread has to read as cut off before it's called stalled: a
 *  daemon or a link that comes straight back isn't one. */
export const STALL_MS = 20_000;

/** The threads whose stall is news: cut off for a moment, within the last
 *  day, and not told of (`told`: each thread's status_changed_at then).
 *  `seen` keeps when each was first seen cut off. */
export function newStalls<T extends Pick<LeftThread, "id" | "status" | "archived" | "status_changed_at">>(
  threads: readonly T[],
  told: Readonly<Record<string, number>>,
  seen: Map<string, number>,
  now: number,
): T[] {
  return threads.filter((t) => {
    if (t.status !== "disconnected" || t.archived) {
      seen.delete(t.id);
      return false;
    }
    if (!seen.has(t.id)) seen.set(t.id, now);
    return now - seen.get(t.id)! >= STALL_MS && told[t.id] !== t.status_changed_at && now - t.status_changed_at < DAY;
  });
}

/** What a thread cut off is sent to go on. */
export const CARRY_ON = "You were cut off mid-work: your session ended before your turn did. Look at what's done (git status, git log, your notes), then carry on from there.";

/** The task a new thread starts with, in a worktree somebody left. */
export const pickUpTask = (why: string) =>
  `Pick up what was left in this worktree (${why.charAt(0).toLowerCase()}${why.slice(1)}). Work out from git and the code what it was for, then finish it and open a pull request, or tell me if it isn't worth finishing. Don't discard anything without asking me.`;

/** What the lead is asked about one it has to look into: where it is, and
 *  whether it may remove it (its level, and its own project's worktree). */
export const askAbout = (title: string, why: string, o: { path: string; machine: string | null; mayRemove: boolean }) =>
  `Look at what's left in the worktree ${title} (${o.path}${o.machine ? ` on ${o.machine}` : ""}): ${why.charAt(0).toLowerCase()}${why.slice(1)}. Has its work landed? ${o.mayRemove ? "If it has, remove it." : "If it has, say so, and I'll remove it."} If not, tell me what's in it and what you'd do.`;
