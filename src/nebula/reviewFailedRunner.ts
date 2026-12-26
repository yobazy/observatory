// Passes a failed review on to the thread that built the pull request
// (reviewFailed.ts, S203): looks at each review thread once its turn is over,
// reads the pull request's comments through gh on the review's machine, and
// sends its builder one message, waking it if it's asleep. When nobody can be
// told, the project's lead is, else you: the review is flagged, with a notice.
// Runs in the app and in a lead's machine's own copy of the rules
// (src/headless/leads.ts); that one goes first where it acts, since it's there
// with every app closed, but it sees only its own machine's threads. An app
// sees them all, so it tells a builder on another machine.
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
import { builderOf, failedMessage, failedVerdict, finish, has, lookedAt, notTakenLine, prsAsked, readPassed, repoAsked, take, untoldLine, waitedOn, type PassedOn, type PrSaid } from "./reviewFailed";
import { turnMs } from "./reviewShared";
import { flash, getState, listedProject, type State } from "./store";
import { ulidMs } from "./codexSession";
import { readOrigins } from "./toParent";
import { logHandoff } from "./traffic";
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

/** Say where it's seen that nobody was told. */
async function tellUntold(review: Agent, projectId: string, key: string, line: string) {
  const s = getState();
  const lead = leadOf(s, projectId);
  if (lead) {
    if (!(await tellNews(lead, `review|${key}`, [line]))) throw new Error("the lead couldn't be told");
    return;
  }
  // A server has nobody to show it to: an app says it.
  if (IS_HAND) throw new Error("no lead to tell");
  const words = line.replace(/^\[observatory\] r/, "R");
  if (!(await flagFollowUp(review.id))) throw new Error("the review couldn't be flagged");
  flash(words);
  void notify("A failed review reached nobody", words);
}

/** Look at `a`'s turn that ended at `end` about pull request `n`. True once
 *  there's nothing more to do about it. */
async function lookAt(a: Agent, projectId: string, n: number, end: number): Promise<boolean> {
  let s = getState();
  const project = s.projects[projectId];
  if (!project) return true;
  const machine = s.machineOf[a.id] ?? null;
  const id = `${projectId}-pr${n}`;
  const taken = await change(machine, id, (r, now) => (lookedAt(r, a.id, end) ? null : take(r, ME, now)));
  if (!taken.changed) return lookedAt(taken.record, a.id, end);
  let settled: { turn?: number; told?: string } = {};
  let waits: string | undefined;
  try {
    const pr = await invokeOn<PrSaid>(machine, "gh_pr_comments", { path: project.repo_path, number: n });
    const repo = repoAsked(a);
    const its = !repo || String(pr.url).toLowerCase().includes(`/${repo}/pull/`);
    const v = its ? failedVerdict(pr, ulidMs(a.id) ?? end, end) : null;
    const key = v && (v.url || `#${n} ${v.at}`);
    if (!v || !key || taken.record.told.includes(key)) {
      settled = { turn: end };
      return true;
    }
    s = getState();
    const startedBy = await starters(machine, Object.values(s.agents).filter((x) => (s.machineOf[x.id] ?? null) === machine && isReview(x)));
    const all = !IS_HAND && allLanded(s);
    const built = builderOf(a, pr, {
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
        if (Date.now() - end < (IS_HAND ? AFTER_APPS_MS : AFTER_MACHINES_MS) || waitedOn(taken.record, key, taken.now)) return false;
      }
      // One you started, of a pull request no thread here built, is yours to
      // read. Left open in the record: another copy may know the builder.
      if (built.missing === "none" && !startedBy(a.id)) return true;
      await tellUntold(a, projectId, key, untoldLine(n, v.url, built.missing, built.name));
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
        await enqueue(b, text, { stay: true, room: true, from: a.id });
      } catch (e) {
        const tries = (refused.get(key) ?? 0) + 1;
        refused.set(key, tries);
        if (tries < MOST_TRIES) throw e;
        await tellUntold(a, projectId, key, notTakenLine(text, b.name, e instanceof Error ? e.message : String(e))!);
        settled = { turn: end, told: key };
        return true;
      }
      void logHandoff({ from: a.id, to: b.id, text });
    }
    settled = { turn: end, told: key };
    return true;
  } finally {
    await change(machine, id, (r, now) => finish(r, ME, a.id, { ...settled, ...(waits && settled.turn === undefined ? { waits: { key: waits, at: now } } : {}) }));
  }
}

const RESTS = new Set<Agent["status"]>(["finished", "disconnected", "terminated"]);

/** The reviews whose last turn is still to look at, the first to end first. */
function due(s: State, now: number): { a: Agent; projectId: string; end: number }[] {
  const from = Math.max(since(), now - MOST_MS);
  return Object.values(s.agents)
    .flatMap((a) => {
      const end = turnMs(a.status_changed_at);
      if (!RESTS.has(a.status) || end < from || done.get(a.id) === end || (next.get(a.id)?.at ?? 0) > now || !isReview(a)) return [];
      const projectId = s.worktrees[a.worktree_id]?.project_id;
      if (!projectId || !looksAfter(projectId)) return [];
      const lead = leadOf(s, projectId);
      return now - end < SETTLE_MS + (lead && yields(lead) ? AFTER_SERVER_MS : 0) ? [] : [{ a, projectId, end }];
    })
    .sort((x, y) => x.end - y.end);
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
    for (const { a, projectId, end } of all) {
      let over = true;
      for (const n of prsAsked(a))
        over =
          (await lookAt(a, projectId, n, end).catch((e) => {
            console.warn(`review of #${n}: ${e instanceof Error ? e.message : String(e)}`);
            return false;
          })) && over;
      if (over) {
        done.set(a.id, end);
        next.delete(a.id);
      } else {
        const looks = (next.get(a.id)?.looks ?? 0) + 1;
        next.set(a.id, { at: now + (looks < QUICK_LOOKS ? AGAIN_MS : SLOWER_MS), looks });
      }
    }
  } finally {
    working--;
  }
}

/** A failed review its builder didn't take: said as when there's none to tell.
 *  False for any other message. */
export function notTaken(builder: Pick<Agent, "id" | "name">, item: Queued, why: string): boolean {
  const review = getState().agents[item.from ?? ""];
  const line = review && notTakenLine(item.text, builder.name, why);
  const projectId = review && getState().worktrees[review.worktree_id]?.project_id;
  if (!line || !projectId) return false;
  void tellUntold(review, projectId, `${item.id}|${why}`, line).catch((e) => flash(`${builder.name} didn't take a failed review: ${e instanceof Error ? e.message : String(e)}`));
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
