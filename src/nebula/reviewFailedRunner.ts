// Passes a failed review on to the thread that built the pull request
// (reviewFailed.ts, S203): looks at each review thread once its turn is over,
// reads the pull request's comments through gh on the review's machine, and
// sends its builder one message, waking it if it's asleep. When nobody can be
// told, the project's lead is, else you: the review is flagged, with a notice.
// Runs in the app and in a lead's machine's own copy of the rules
// (src/headless/leads.ts); that one goes first where it acts, since it's there
// with every app closed, but it sees only its own machine's threads. An app
// sees them all, so it tells a builder on another machine.
//
// A review by something that isn't a thread here (a job that reviews pull
// requests, S204) is only its comment. The pull requests the app looks up
// anyway (prs.ts) say when one has a verdict; its comments are read then.
import { useEffect } from "react";
import { allCards } from "./cards";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { allLanded } from "./landed";
import { leadIds } from "./lead";
import { yields } from "./leadBook";
import { handNow, looksAfter } from "./leadHandNow";
import { tellNews } from "./leadTell";
import { lineageOf } from "./lineage";
import { notify } from "./notify";
import { flagFollowUp } from "./organize";
import { enqueue } from "./queue";
import type { Queued } from "./queueStore";
import { builderOf, commentIn, failedMessage, failedVerdict, finish, has, lookedAt, notTakenLine, prsAsked, readPassed, repoAsked, standingVerdict, take, untoldLine, waitedOn, type PassedOn, type PrSaid, type Reviewer } from "./reviewFailed";
import { turnMs } from "./reviewShared";
import { flash, getState, listedProject, type State } from "./store";
import { ulidMs } from "./codexSession";
import { readOrigins } from "./toParent";
import { logHandoff } from "./traffic";
import type { SaidVerdict } from "./prVerdict";
import type { Agent } from "./types";
import { isReview } from "./workItems";
import { IS_HAND } from "../web/platform";

const TICK_MS = 10_000;
/** After a turn ends, for its status to settle. */
const SETTLE_MS = 10_000;
/** What an app waits longer where a server acts for the project's lead. */
const AFTER_SERVER_MS = 30_000;
/** And how long a server gives an app that sees more machines before it says
 *  there's no builder. */
const AFTER_APPS_MS = 3 * 60_000;
/** The same for a comment, which an app sees when it next looks at the pull
 *  request (prs.ts, every five minutes). */
const AFTER_POLL_MS = 8 * 60_000;
/** And an app a machine it can't reach. */
const AFTER_MACHINES_MS = 60 * 60_000;
/** Looked at again this often, and less so once that's been a while: each look asks GitHub. */
const AGAIN_MS = 30_000;
const SLOWER_MS = 3 * 60_000;
const QUICK_LOOKS = 20;
/** A builder still at work this long after is let be. */
const MOST_MS = 3 * 24 * 60 * 60_000;

/** This run of this copy. */
const ME = crypto.randomUUID();
const SINCE = "observatory.reviewFailed.since";

/** One verdict to look for. */
interface Case {
  /** Whose: its turns are counted by it, here and in the record. */
  id: string;
  /** The review's thread; null for a comment by something else. */
  review: Agent | null;
  by: Reviewer;
  projectId: string;
  n: number;
  end: number;
  verdict: (pr: PrSaid) => SaidVerdict | null;
}

/** Verdicts this copy has passed on, whichever record it wrote that in: a
 *  branch can be checked out on two machines. */
const passed = new Set<string>();
/** Turns looked at, by review, and when to look again at the others. */
const done = new Map<string, number>();
const next = new Map<string, { at: number; looks: number }>();
/** How often a builder wouldn't take a verdict: it didn't wake, say. */
const refused = new Map<string, number>();
const MOST_TRIES = 5;
let working = 0;
/** Looks under way: a server switched off finishes them first. */
export const passingOn = () => working;

/** When this copy first looked: what ended before then was seen to already. */
function since(): number {
  const had = Number(localStorage.getItem(SINCE));
  if (had > 0) return had;
  const now = Date.now();
  localStorage.setItem(SINCE, String(now));
  return now;
}

const leadOf = (s: State, projectId: string) => {
  const lead = (allCards()[projectId] ?? allCards()[listedProject(s, projectId) ?? ""])?.lead?.agentId;
  return lead && s.agents[lead]?.archived === false ? lead : null;
};

/** One change to a pull request's record, on the machine of its review. */
async function change(machine: string | null, id: string, f: (r: PassedOn, now: number) => PassedOn | null): Promise<{ record: PassedOn; changed: boolean; now: number }> {
  for (let tries = 0; tries < 10; tries++) {
    const { rev, now, record } = await invokeOn<{ rev: number; now: number; record: unknown }>(machine, "review_record_read", { agent: id });
    const was = readPassed(record);
    const to = f(was, now);
    if (!to) return { record: was, changed: false, now };
    if (await invokeOn<boolean>(machine, "review_record_write", { agent: id, rev, record: to })) return { record: to, changed: true, now };
  }
  throw new Error("the pull request's record keeps changing");
}

/** Who started a review, by its machine, else by this app's own record. */
async function starters(machine: string | null, threads: readonly Agent[]): Promise<(id: string) => string | null> {
  const asked = threads.map((a) => ({ id: a.id, prompts: a.recent_prompts.map((p) => [p.submitted_at, p.text.slice(0, 120)]) }));
  const said = readOrigins(await invokeOn<unknown>(machine, "thread_origins", { threads: asked }).catch(() => null));
  return (id) => {
    const e = lineageOf(id);
    return said[id]?.by ?? (e && e.startedBy !== "automation" ? (e.by ?? e.parent) : null);
  };
}

/** Say where it's seen that nobody was told; `flag` is the thread to flag for
 *  you when there's no lead. */
async function tellUntold(flag: string | null, projectId: string, key: string, line: string) {
  const s = getState();
  const lead = leadOf(s, projectId);
  if (lead) {
    if (!(await tellNews(lead, `review|${key}`, [line]))) throw new Error("the lead couldn't be told");
    return;
  }
  // A server has nobody to show it to: an app says it.
  if (IS_HAND) throw new Error("no lead to tell");
  const words = line.replace(/^\[observatory\] r/, "R");
  if (flag && !(await flagFollowUp(flag))) throw new Error("the review couldn't be flagged");
  flash(words);
  void notify("A failed review reached nobody", words);
}

/** Look for one verdict. True once there's nothing more to do about it. */
async function lookAt({ id: whose, review, by, projectId, n, end, verdict }: Case): Promise<boolean> {
  let s = getState();
  const project = s.projects[projectId];
  if (!project) return true;
  const machine = s.machineOf[review?.id ?? projectId] ?? null;
  const id = `${projectId}-pr${n}`;
  const taken = await change(machine, id, (r, now) => (lookedAt(r, whose, end) ? null : take(r, ME, now)));
  if (!taken.changed) return lookedAt(taken.record, whose, end);
  let settled: { turn?: number; told?: string } = {};
  let waits: string | undefined;
  try {
    const pr = await invokeOn<PrSaid>(machine, "gh_pr_comments", { path: project.repo_path, number: n });
    const v = verdict(pr);
    const key = v && (v.url || `#${n} ${v.at}`);
    if (!v || !key || passed.has(key) || taken.record.told.includes(key)) {
      settled = { turn: end };
      return true;
    }
    s = getState();
    const startedBy = review ? await starters(machine, Object.values(s.agents).filter((x) => (s.machineOf[x.id] ?? null) === machine && isReview(x))) : () => null;
    const all = !IS_HAND && allLanded(s);
    const built = builderOf(by, pr, {
      all,
      threads: Object.values(s.agents),
      worktrees: s.worktrees,
      listedAs: (p) => listedProject(s, p) ?? p,
      startedBy,
      leads: leadIds(allCards(), s.prefs.topLead),
    });
    if (!("agent" in built)) {
      if (!all) {
        // It may be on a machine that isn't in yet, or that this copy never
        // sees; a copy that found it there is waiting to tell it.
        if (Date.now() - end < (!IS_HAND ? AFTER_MACHINES_MS : review ? AFTER_APPS_MS : AFTER_POLL_MS) || waitedOn(taken.record, key, taken.now)) return false;
      }
      // One you started, of a pull request no thread here built, is yours to
      // read. Left open in the record: another copy may know the builder.
      if (built.missing === "none" && !startedBy(by.id)) return true;
      await tellUntold(review?.id ?? null, projectId, key, untoldLine(n, v.url, built.missing, built.name));
      settled = { turn: end, told: key };
      return true;
    }
    waits = key;
    const b = s.agents[built.agent];
    // Typed by a copy that stopped before it could say so.
    const went = has([...b.recent_prompts.map((p) => p.text), ...(s.queue[b.id] ?? []).map((q) => q.text)], v.url);
    if (!went) {
      // Not queued here: a queue goes only while this copy is open.
      if (b.status === "running" || (b.status === "needs_feedback" && !s.limits[b.id])) return false;
      const hand = handNow();
      await hand?.refresh();
      if (hand && (!hand.on() || hand.holds(b.id).has("queued"))) return false;
      // Still this copy's, and for as long as waking it takes.
      if (!(await change(machine, id, (r, now) => (r.doing?.copy === ME ? take(r, ME, now) : null))).changed) return false;
      const text = failedMessage(n, v);
      try {
        await enqueue(b, text, { stay: true, room: true, from: review?.id ?? by.worktree_id });
      } catch (e) {
        const tries = (refused.get(key) ?? 0) + 1;
        refused.set(key, tries);
        if (tries < MOST_TRIES) throw e;
        await tellUntold(review?.id ?? b.id, projectId, key, notTakenLine(text, b.name, e instanceof Error ? e.message : String(e))!);
        settled = { turn: end, told: key };
        return true;
      }
      if (review) void logHandoff({ from: review.id, to: b.id, text });
    }
    settled = { turn: end, told: key };
    return true;
  } finally {
    if (settled.told) passed.add(settled.told);
    await change(machine, id, (r, now) => finish(r, ME, whose, { ...settled, ...(waits && settled.turn === undefined ? { waits: { key: waits, at: now } } : {}) }));
  }
}

const RESTS = new Set<Agent["status"]>(["finished", "disconnected", "terminated"]);

/** How long a comment waits for a review's thread that's still at work. */
const REVIEWING_MS = 30 * 60_000;

/** Whether a review's own thread is still to be looked at for pull request `n`:
 *  who asked for it says more of who built it than the comment does. */
const reviewComes = (s: State, projectId: string, n: number, at: number, from: number, now: number) =>
  Object.values(s.agents).some((a) => {
    const project = s.worktrees[a.worktree_id]?.project_id;
    if (!project || !isReview(a) || !prsAsked(a).includes(n) || listedProject(s, project) !== listedProject(s, projectId)) return false;
    const end = turnMs(a.status_changed_at);
    return RESTS.has(a.status) ? end >= Math.max(from, at - SETTLE_MS) && done.get(a.id) !== end : !a.archived && now - at < REVIEWING_MS;
  });

/** What's still to look at, the first to end first. */
function due(s: State, now: number): Case[] {
  const from = Math.max(since(), now - MOST_MS);
  const waits = (id: string, end: number) => end >= from && done.get(id) !== end && (next.get(id)?.at ?? 0) <= now;
  const reviews = Object.values(s.agents).flatMap((a): Case[] => {
    const end = turnMs(a.status_changed_at);
    if (!RESTS.has(a.status) || !waits(a.id, end) || !isReview(a)) return [];
    const projectId = s.worktrees[a.worktree_id]?.project_id;
    if (!projectId || !looksAfter(projectId)) return [];
    const lead = leadOf(s, projectId);
    if (now - end < SETTLE_MS + (lead && yields(lead) ? AFTER_SERVER_MS : 0)) return [];
    const repo = repoAsked(a);
    const its = (pr: PrSaid) => !repo || String(pr.url).toLowerCase().includes(`/${repo}/pull/`);
    return prsAsked(a).map((n) => ({ id: a.id, review: a, by: a, projectId, n, end, verdict: (pr) => (its(pr) ? failedVerdict(pr, ulidMs(a.id) ?? end, end) : null) }));
  });
  const comments = Object.entries(s.prs).flatMap(([worktreeId, p]): Case[] => {
    const wt = s.worktrees[worktreeId];
    if (!wt || wt.is_main || p.kind !== "found" || p.branch !== wt.branch || (p.pr.state !== "open" && p.pr.state !== "draft")) return [];
    const { verdict: v, committedAt, number: n, url } = p.pr;
    const id = `pr-${worktreeId}`;
    if (!v || v.pass || v.at < (committedAt ?? 0) || !waits(id, v.at) || !looksAfter(wt.project_id) || reviewComes(s, wt.project_id, n, v.at, from, now)) return [];
    return [{ id, review: null, by: commentIn(worktreeId, v.at), projectId: wt.project_id, n, end: v.at, verdict: (pr) => (pr.url === url ? standingVerdict(pr) : null) }];
  });
  return [...reviews, ...comments].sort((x, y) => x.end - y.end);
}

async function look() {
  const s = getState();
  if (working || !s.loaded || s.link.state !== "connected") return;
  working++;
  try {
    const now = Date.now();
    const all = due(s, now);
    const hand = handNow();
    if (!all.length || (hand && !(await hand.refresh().then(() => hand.on(), () => false)))) return;
    // A review asked about several is looked at again until each is over.
    const left = new Set<string>();
    for (const c of all) {
      const over = await lookAt(c).catch((e) => {
        console.warn(`review of #${c.n}: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      });
      if (!over) left.add(c.id);
    }
    for (const { id, end } of all) {
      if (!left.has(id)) {
        done.set(id, end);
        next.delete(id);
      } else if ((next.get(id)?.at ?? 0) <= now) {
        const looks = (next.get(id)?.looks ?? 0) + 1;
        next.set(id, { at: now + (looks < QUICK_LOOKS ? AGAIN_MS : SLOWER_MS), looks });
      }
    }
  } finally {
    working--;
  }
}

/** A failed review its builder didn't take: said as when there's none to tell.
 *  False for any other message. */
export function notTaken(builder: Pick<Agent, "id" | "name">, item: Queued, why: string): boolean {
  const s = getState();
  const from = item.from ?? "";
  // From a review's thread, or for a comment from the branch's checkout.
  const line = notTakenLine(item.text, builder.name, why);
  const projectId = s.worktrees[s.agents[from]?.worktree_id ?? from]?.project_id;
  if (!line || !projectId) return false;
  void tellUntold(s.agents[from] ? from : s.agents[builder.id] ? builder.id : null, projectId, `${item.id}|${why}`, line).catch((e) => flash(`${builder.name} didn't take a failed review: ${e instanceof Error ? e.message : String(e)}`));
  return true;
}

/** Mount once. */
export function useReviewFailedRunner() {
  useEffect(() => {
    if (isPreview()) return;
    since();
    const timer = setInterval(() => void look(), TICK_MS);
    return () => clearInterval(timer);
  }, []);
}
