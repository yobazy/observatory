// Runs the check before "done" (review.ts) when a thread's turn ends while
// the app is watching: the thread was seen running, and now isn't. Threads
// already finished when the app started, or opened to read, are never
// reviewed. Off unless `reviewOn`, or the thread is Careful (its own level,
// else its project's or the app's default), and
// never for a Quick one (care.ts). Each review runs its card's checks in
// the checkout and makes one reviewer call; one review at a time. All of it
// happens on the thread's machine, and the thread's record there
// (reviewBook.ts) is claimed first, so of the copies that saw the turn end,
// apps and that machine's server (src/headless/leads.ts), one checks it.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview, readCardSources } from "./client";
import { allBatches } from "./batch";
import { allCards, cardFor, draftChecks } from "./cards";
import { carefulChecked, reviewWanted } from "./care";
import { threadCare } from "./threadCare";
import { leadIds } from "./lead";
import { baseBranch, loadDiff } from "./diff";
import { refreshGit } from "./git";
import { handNow, looksAfter } from "./leadHandNow";
import { enqueue } from "./queue";
import {
  criteriaFor,
  failsSoFar,
  keysMatch,
  freshRound,
  hasChanges,
  loadReviews,
  needsReview,
  previewReviewReply,
  promptedTurn,
  pruneReviews,
  reviewKey,
  reviewPass,
  saveReview,
  setChecking,
  type ReviewRecord,
} from "./review";
import { claimReview, machineNow, onReviewFree, passReview, readShared, reviewState, runChecks, runReviewer, settleReview, shareReview, syncReviews, toldReview } from "./reviewBook";
import { turnMs } from "./reviewShared";
import { getState, projectOfWorktree, subscribe } from "./store";
import type { Transcript } from "./transcript";
import { loadTriage } from "./triage";
import { triageNow } from "./triageRunner";
import type { Agent } from "./types";

/** After a turn ends, wait for the burst of status changes and the git
 *  poll before looking. */
const SETTLE = 10_000;
/** A server's own copy waits this much longer: an open app knows more (your
 *  drafts, the checks it drafts for a card without any), so it gets there
 *  first. And longer where the app triages first, which is a model call. */
const AFTER_APPS = 20_000;
const AFTER_TRIAGE = 60_000;
/** How often what the other copies found is taken in. */
const SYNC_MS = 15_000;

/** HEAD when each watched thread's turn started, so new commits count as
 *  changes, and when it started. Lost on quit. */
const starts = new Map<string, { head: string | null; at: number }>();
/** When each watched thread's last turn ended, and when this copy saw it
 *  begin, by its machine's clock (ms). */
const ends = new Map<string, number>();
const ran = new Map<string, number>();
/** Nebula's time for each thread's last end seen here. */
const stamps = new Map<string, number>();
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
let chain: Promise<unknown> = Promise.resolve();

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The thread's first prompt: from its log when it can be read, else the
 *  oldest prompt nebula still lists. */
async function firstPrompt(a: Agent): Promise<string> {
  const oldest = [...a.recent_prompts].sort((x, y) => x.submitted_at - y.submitted_at)[0];
  const fallback = oldest?.text ?? "";
  if (!a.session_id || (a.kind !== "claude" && a.kind !== "codex")) return fallback;
  try {
    const t = isPreview()
      ? (await import("./mock")).mockTranscript(getState(), a.id)
      : await invoke<Transcript | null>("thread_transcript", { session: a.session_id, from: 0, kind: a.kind });
    return t?.entries.find((e) => e.kind === "you")?.text ?? fallback;
  } catch {
    return fallback;
  }
}

/** The card's checks, drafted from the checkout's files when the card has
 *  none saved yet (or there's no card). */
async function checksFor(projectId: string, path: string): Promise<{ checks: string[]; off: boolean } | null> {
  const card = cardFor(projectId);
  if (card?.checks) return { checks: card.checks, off: card.reviewOff === true };
  // A server by itself runs the checks on the card as an app saved them, and
  // drafts none: nothing it reads in a thread's checkout becomes a command
  // with nobody there. A card with none yet is left for an app.
  if (handNow()) return null;
  const sources = await readCardSources(path).catch(() => null);
  return { checks: sources ? draftChecks(sources.files) : [], off: card?.reviewOff === true };
}

/** The Dispatch task this thread took, if it took one. */
function taskText(agentId: string): string | null {
  for (const b of allBatches()) for (const t of b.tasks) if (t.agentId === agentId) return t.text;
  return null;
}

/** Whether this thread's turns are checked: its care (effectiveCare), with Standard following `reviewOn`. */
function wanted(agentId: string): boolean {
  const { prefs } = getState();
  return reviewWanted(prefs.reviewOn, threadCare(getState(), agentId).level);
}

async function review(agentId: string) {
  // A server's own copy goes by what the apps say now, and starts nothing
  // while it's switched off or can't tell.
  const hand = handNow();
  if (hand && !(await hand.refresh().then(() => hand.on(), () => false))) return;
  let s = getState();
  const a0 = s.agents[agentId];
  // A project's lead, or the top lead, isn't reviewed: nothing is triaged or checked for it.
  if (!a0 || !wanted(a0.id) || leadIds(allCards(), getState().prefs.topLead).has(agentId)) return;
  const wt = s.worktrees[a0.worktree_id];
  const project = projectOfWorktree(s, a0.worktree_id);
  // Nor in a project it wasn't told of.
  if (!wt || !project || !looksAfter(project.id)) return;
  // Triage first, so a turn that ended on a question isn't reviewed. Only an app can.
  if (!hand && s.prefs.triageOn === true) await triageNow().catch(() => null);
  await refreshGit([wt.id]);
  s = getState();
  const a = s.agents[agentId];
  const g = s.git[wt.id];
  if (!a || a.archived || a.status === "running" || !g || "error" in g) return;
  // The content, not just the counts: a fix on the same line as the break
  // changes no count, and must still get its second review.
  const content = await reviewState(wt.path, a.id).catch(() => null);
  if (content === null) return;
  // What another copy made of its turns so far counts here too.
  const read = await readShared(a.id);
  const key = reviewKey(g, content);
  const rec = loadReviews()[a.id];
  const fresh = freshRound(rec, a.recent_prompts);
  // A check that can't be noted on the thread's machine isn't run, and the row says so, once per state.
  const unnoted = (why: string) => {
    if (!hand && !(rec?.state === "error" && keysMatch(rec.key, key))) saveReview(a.id, { state: "error", key, failures: [], error: `its record on the thread's machine ${why}`, fails: failsSoFar(rec, fresh), at: machineNow(a.id) });
  };
  const card = await checksFor(project.id, wt.path);
  if (!card) return;
  const { checks, off } = card;
  const triaged = loadTriage()[a.id];
  const waits = a.status === "needs_feedback" || !!s.limits[a.id];
  const label = waits ? "decision" : triaged?.label;
  const start = starts.get(a.id);
  if (!promptedTurn(a.recent_prompts, start?.at)) return;
  const changed = hasChanges(g, start?.head);
  const lead = leadIds(allCards(), getState().prefs.topLead).has(a.id);
  const care = threadCare(s, a.id);
  const careful = care.level === "careful";
  const turn = ends.get(a.id) ?? a.status_changed_at;
  if (!needsReview({ changed, label, checks, off, key, rec, fresh, lead, careful: carefulChecked(care, off) })) {
    // A turn that waits on you is nobody's to check: said for its machine's
    // server, which has no triage to tell, when the label is this turn's.
    // Any other no is this copy's own.
    const thisTurn = waits || !!triaged?.key.startsWith(`${a.status}|${a.status_changed_at}|`);
    if (!hand && changed && label === "decision" && thisTurn) await passReview(a.id, turn);
    return;
  }
  if (!read) return unnoted("couldn't be read");
  const claimed = await claimReview(a.id, turn).catch((e) => void unnoted(`couldn't be written: ${errText(e)}`));
  if (!claimed) return;
  setChecking(a.id, true);
  // What it finds is in the thread's record before anything is done about it.
  let shared = Promise.resolve(true);
  const save = (r: ReviewRecord) => {
    saveReview(a.id, r);
    shared = shared.then(() => shareReview(a.id, r, r.state === "failed" && !!r.sent && !r.error));
  };
  const send = async (text: string) => {
    if (!(await shared)) throw new Error("this thread's check isn't this copy's any more");
    // Words of yours that came to wait for it in an app meanwhile go first.
    const yours = await hand?.refresh().then(() => hand.holds(a.id));
    if (yours?.has("draft") || yours?.has("queued")) throw new Error("a message of yours waits for the thread");
    const how = await enqueue(getState().agents[a.id] ?? a, text, { stay: true });
    await toldReview(a.id);
    return how;
  };
  // The copy before this one found it failing and went before it could say so.
  const untold = claimed.unsent && rec?.state === "failed" && !!rec.sent;
  try {
    // Unchanged since: said now, and not counted as failing again.
    if (untold && keysMatch(rec.key, key)) return void (await send(rec.sent!).catch((e) => save({ ...rec, error: `Couldn't send the failures back: ${errText(e)}` })));
    await reviewPass({
      on: true,
      // Changed since: checked afresh, and that fail the thread never heard of isn't counted.
      prev: untold ? undefined : rec,
      fails: untold ? 0 : failsSoFar(rec, fresh),
      key,
      checks,
      context: async () => {
        const diff = await loadDiff(wt, baseBranch(wt) ? "branch" : "uncommitted").catch(() => null);
        return {
          project: project.name,
          branch: wt.branch,
          criteria: criteriaFor(taskText(a.id), await firstPrompt(a)),
          files: diff?.files ?? [],
          truncated: diff?.truncated,
        };
      },
      snapshot: () => reviewState(wt.path, a.id),
      runChecks: (c) => runChecks(wt.path, c, a.id, careful),
      runReviewer: (prompt) => runReviewer(wt.path, prompt, a.id, careful, () => previewReviewReply(prompt)),
      busy: () => getState().agents[a.id]?.status === "running",
      send,
      save,
      now: () => machineNow(a.id),
    });
  } catch (e) {
    save({ state: "error", key, failures: [], error: errText(e), fails: failsSoFar(rec, fresh), at: machineNow(a.id) });
  } finally {
    await shared;
    setChecking(a.id, false);
    await settleReview(a.id);
    const { agents, hubs, loaded } = getState();
    // Not while another machine's threads are still to come: theirs would go.
    if (loaded && Object.values(hubs).every((h) => h.loaded)) pruneReviews((id) => !!agents[id]);
  }
}

/** Queue a review for after the settle, one at a time. */
function schedule(agentId: string) {
  const prev = waiting.get(agentId);
  if (prev) clearTimeout(prev);
  waiting.set(
    agentId,
    setTimeout(() => {
      waiting.delete(agentId);
      chain = chain.then(() => review(agentId)).catch(() => null);
    }, SETTLE + (handNow() ? AFTER_APPS + (getState().prefs.triageOn === true ? AFTER_TRIAGE : 0) : 0)),
  );
}

/** A status change seen: a turn starting is noted, one ending is queued
 *  for review. */
function changed(agent: Agent, from: Agent["status"]) {
  if (agent.status === "running") {
    const g = getState().git[agent.worktree_id];
    starts.set(agent.id, { head: g && !("error" in g) ? g.head : null, at: Date.now() });
    ran.set(agent.id, machineNow(agent.id));
    const t = waiting.get(agent.id);
    if (t) clearTimeout(t);
    waiting.delete(agent.id);
  } else if (from === "running") {
    // Nebula's time for the end. Where it missed an end, its time stays as
    // it was for the turn before: then, when this copy saw the turn begin.
    const at = turnMs(agent.status_changed_at);
    ends.set(agent.id, stamps.get(agent.id) === at ? Math.max(at, ran.get(agent.id) ?? 0) : at);
    stamps.set(agent.id, at);
    if (wanted(agent.id)) schedule(agent.id);
  }
}

/** Mount once. Watches the store's statuses rather than the daemon's
 *  events, so the browser preview's turns count too. Statuses first seen
 *  (on load, or a new thread) are only noted: only a turn this app saw
 *  running is reviewed, never an old thread opened to read. */
export function useReviewRunner() {
  useEffect(() => {
    const seen = new Map<string, Agent["status"]>();
    let agents: Record<string, Agent> | null = null;
    const check = () => {
      const s = getState();
      if (s.agents === agents) return;
      agents = s.agents;
      for (const a of Object.values(s.agents)) {
        const was = seen.get(a.id);
        seen.set(a.id, a.status);
        // First seen: noted only. One already running counts once it ends,
        // with its start unknown.
        if (was !== undefined && was !== a.status) changed(a, was);
      }
      for (const id of seen.keys()) if (!s.agents[id]) seen.delete(id);
    };
    const off = subscribe(check);
    check();
    // A thread another copy had is looked at again once that copy is done, or gone.
    onReviewFree((id) => void (chain = chain.then(() => review(id)).catch(() => null)));
    const sync = setInterval(() => void syncReviews(), SYNC_MS);
    void syncReviews();
    return () => {
      off();
      clearInterval(sync);
      waiting.forEach((t) => clearTimeout(t));
      waiting.clear();
    };
  }, []);
}
