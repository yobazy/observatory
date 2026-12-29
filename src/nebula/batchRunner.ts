// Launches Dispatch's batches (batch.ts) as there's room: starts each pending
// task its machine has the memory, disk and threads for (launchRoom.ts),
// within each Shared project's own limit, and not while spend is over a
// budget (budgetHold.ts). Sent only while the app is open; pending tasks
// wait in localStorage across launches.
import { checkProviders, conditions } from "./dispatchConditions";
import { confirmDependency, observeOutcomes } from "./outcomes";
import { recommend } from "./adaptive";
import { askModels, localModels } from "./models";
import { localChoice } from "./dispatchPolicy";
import { enabledKinds } from "./harnesses";
import { useEffect } from "react";
import { createAgent, defaultKind, followUp } from "./actions";
import { readSettings, request } from "./client";
import { settingsFor } from "./settingsFor";
import { allCards, cardFor, homeCard, saveCard } from "./cards";
import { workBase } from "./startFrom";
import { takenBranches } from "./fanout";
import { newWorktree } from "./worktrees";
import { enqueue, isIdle } from "./queue";
import { askLineNow } from "./leadRunner";
import { cancellingStart, mayLaunch } from "./leadStarts";
import { becameThreads } from "./ideaList";
import { markStarted, setDone } from "./ideas";
import { loadPrefs, type DesktopPrefs } from "./theme";
import { flash, getState, subscribe } from "./store";
import { decideSummary } from "./board";
import { notify } from "./notify";
import { play } from "./delight";
import {
  allBatches,
  dismissBatch,
  undismissBatch,
  batchCounts,
  homeSignature,
  launchTask,
  reconcile,
  shouldRetry,
  updateBatch,
  updateTask,
  type BatchTask,
  type LaunchDeps,
  type Outcome,
} from "./batch";
import { handNow } from "./leadHandNow";
import { holds, launchPick } from "./budgetHold";
import { budgeted, stillAdding } from "./budgetSpend";
import { waitingWords } from "./launchOrder";
import { limitsNow, waitsNow } from "./launchRoom";
import { afterThrow } from "./unsent.ts";
import { readLoad } from "./machineLoadWatch";

/** Tasks whose launch request is out from this run of the app. A task left
 *  `launching` and not in here was cut short by a quit: `reconcile` settles it. */
const inflight = new Set<string>();
/** Branch names picked by launches still in flight, so two tasks in one
 *  project don't both pick the same one before either worktree exists. */
const reserved = new Set<string>();
/** How old a machine's reading may be while tasks wait for it. */
const READ_MS = 10_000;

const clip = (s: string, n = 48) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function deps(batchId: string, taskId: string): Promise<LaunchDeps> {
  const settings = await readSettings().catch(() => ({}) as Record<string, unknown>);
  const base = settings.worktree_base_branch;
  return {
    world: () => {
      const s = getState();
      return { projects: s.projects, worktrees: s.worktrees, agents: s.agents, cards: allCards() };
    },
    kind: defaultKind(settings),
    isIdle: (a) => isIdle(a),
    queuedFor: (id) => getState().queue[id]?.length ?? 0,
    followUp: (a, text) => followUp(a, text, { select: false }),
    // A batch's next step waits out the thread's subagents too.
    enqueue: (a, text) => enqueue(a, text, { afterAgents: true }),
    unarchive: async (id) => {
      await request("UnarchiveAgent", { id });
    },
    createAgent: async (worktree, prompt, kind, origin, launch) =>
      createAgent({ worktree, kind: kind ?? defaultKind(settings), settings: await settingsFor(worktree, settings), prompt, select: false, origin, launch }),
    createWorktree: async (project, branch) => {
      reserved.add(`${project}/${branch}`);
      // The project's base, else Settings', else origin's default (startFrom.ts).
      const id = await newWorktree(project, branch, workBase(cardFor(project), base).ref);
      updateTask(batchId, taskId, { createdBranch: branch });
      return id;
    },
    takenBranches: async (project) => {
      const taken = await takenBranches(project);
      for (const r of reserved) if (r.startsWith(`${project}/`)) taken.add(r.slice(project.length + 1));
      return taken;
    },
    addProject: async (path) => {
      const created = await request("AddProject", { path, name: null, create_missing: false });
      if (!created || !("Project" in created)) throw new Error("The daemon didn't return the project.");
      return created.Project;
    },
    adoptHome: (projectId) => {
      const home = homeCard();
      // saveCard drops the folder's card: it was a card only for being Home.
      if (home) saveCard(projectId, { ...home.card, isHome: true });
    },
    progress: (patch) => updateTask(batchId, taskId, patch),
    askLine: askLineNow,
  };
}

function settle(batchId: string, t: BatchTask, outcome: Outcome) {
  const now = Date.now();
  if (outcome.state === "launched") {
    updateTask(batchId, t.id, { state: "launched", agentId: outcome.agentId, launchedAt: now, note: outcome.note });
  } else if (outcome.state === "pending") {
    updateTask(batchId, t.id, { state: "pending", launchingAt: undefined });
    if (outcome.note) flash(`“${clip(t.text)}” waits: ${outcome.note}`, 6000);
  } else if (outcome.state === "blocked") {
    updateTask(batchId, t.id, { state: "blocked", note: outcome.note, blockedOnHome: outcome.blockedOnHome, blockedAt: now });
  } else {
    updateTask(batchId, t.id, { state: "failed", note: outcome.note });
  }
  if (outcome.state === "blocked" || outcome.state === "failed") {
    flash(`Dispatch couldn't start “${clip(t.text)}”: ${outcome.note}`, 6000);
  } else if (outcome.state === "launched") {
    const c = batchCounts(allBatches().flatMap((b) => b.tasks), getState().agents);
    const how = outcome.note === "queued" ? "Queued" : "Started";
    flash(`${how} “${clip(t.text)}”. Dispatch: ${c.working} working${c.waiting ? `, ${waitingWords(c.waiting, waitsNow())}` : ""}`, c.waiting ? 5000 : undefined);
  }
}

async function launch(batchId: string, t: BatchTask) {
  if (cancellingStart(t.id)) return;
  // Saved before anything goes out: the next tick, or the next launch of
  // the app, sees it taken.
  updateTask(batchId, t.id, { state: "launching", launchingAt: Date.now(), note: undefined, routedKind: undefined });
  inflight.add(t.id);
  let outcome: Outcome;
  try {
    // One a lead asked for may be another copy's to start by now.
    const mine = await mayLaunch(t, batchId).catch(() => null);
    if (mine === false) return;
    if (mine === null) return updateTask(batchId, t.id, { state: "pending", launchingAt: undefined });
    const d = await deps(batchId, t.id);
    if (!(await confirmDependency(batchId, t).catch(() => false))) {
      updateTask(batchId, t.id, { state: "pending", launchingAt: undefined });
      return;
    }
    if (t.policy?.provider && localChoice(t)) {
      const current = await readSettings().then(enabledKinds, () => []);
      // Saved with no wait between, so the next launch's pick counts this one.
      const { kind, model, reason } = recommend(t, t.policy.learn ? allBatches().flatMap(b => b.tasks) : [], getState().agents,
        { ...conditions(), enabled: current }, localModels, Date.now());
      if (!kind || getState().machineOf[t.projectId!]) {
        updateTask(batchId, t.id, { state: "pending", launchingAt: undefined });
        return;
      }
      updateTask(batchId, t.id, { routedKind: kind, routeReason: t.policy.learn ? reason : undefined });
      outcome = await launchTask({ ...t, kind, launch: model ? { model } : undefined }, d);
    } else outcome = await launchTask(t, d);
  } catch (e) {
    outcome = afterThrow(t, e);
  } finally {
    inflight.delete(t.id);
  }
  // Whatever the branch name reservations were for exist now, or never will.
  if (!inflight.size) reserved.clear();
  settle(batchId, t, outcome);
}

let prefsLoaded: DesktopPrefs | null = null;

/** Each batch's one banner, when every task in it has settled: "4 done,
 *  1 needs you". Its sessions' own banners are held back (notify.ts). */
function summarize(now: number) {
  const s = getState();
  const queued = (id: string) => s.queue[id]?.length ?? 0;
  for (const b of allBatches()) {
    const { fire, patch } = decideSummary(b, s.agents, queued, now);
    if (patch) updateBatch(b.id, patch);
    if (fire) {
      // No banners in the browser preview: the line at the bottom says it.
      void notify(fire, "Dispatch").catch(() => flash(`Dispatch: ${fire}`, 6000));
      play("done");
    }
  }
}

/** Ideas sent to Dispatch say which thread they became. Read off the board each
 *  pass, so a launch found again after a quit counts too. */
function linkIdeas() {
  const tasks = allBatches().flatMap((b) => b.tasks.filter((t) => t.ideaId || t.ideaIds?.length).map((t) => ({ ...t, batchId: b.id, dismissed: b.dismissed })));
  for (const { task, idea, as } of becameThreads(tasks, getState().prefs.ideas ?? [])) {
    // One that failed or was blocked keeps its ideas, for when it's retried after all.
    updateTask(task.batchId, task.id, task.ideasBack || (task.state !== "cancelled" && task.state !== "launched") ? { ideasBack: !task.ideasBack } : { ideaId: undefined, ideaIds: undefined });
    if (as) void (as === "open" ? setDone([idea], false) : markStarted([idea], as));
  }
}

/** One pass: settle launches cut short, retry what Home blocked, start
 *  what the caps and budgets have room for, link ideas to their threads, and
 *  report batches that have settled. */
function tick() {
  const s = getState();
  if (!s.loaded || s.link.state !== "connected" || !prefsLoaded) return;
  const now = Date.now();
  const cards = allCards();
  const sig = homeSignature(cards);

  observeOutcomes();
  const claimed = new Set(allBatches().flatMap((b) => b.tasks.map((t) => t.agentId).filter((x): x is string => !!x)));
  for (const b of allBatches()) {
    for (const t of b.tasks) {
      if (t.state === "launching" && !inflight.has(t.id)) {
        const patch = reconcile(t, s.agents, claimed, now);
        if (patch?.agentId) claimed.add(patch.agentId);
        if (patch) updateTask(b.id, t.id, patch);
      } else if (shouldRetry(t, sig, now, b.dismissed)) {
        updateTask(b.id, t.id, { state: "pending", note: undefined });
      }
    }
  }

  const all = allBatches().flatMap((b) => b.tasks.map((t) => ({ batchId: b.id, t })));
  // Worked out only when something is pending: the holds sum the usage report.
  const pending = all.filter((x) => x.t.state === "pending");
  // Under a budget, not before what's been spent on every machine is known. A
  // serve goes by its own rule, and says so (leadStarts.ts handMay).
  if (pending.length && (handNow() || !budgeted(s.prefs, cards) || !stillAdding(s, performance.now()))) {
    if (pending.some(({ t }) => t.policy?.provider)) checkProviders();
    if (pending.some(({ t }) => t.policy?.learn)) {
      for (const k of conditions().enabled) askModels(k, null);
    }
    const limits = limitsNow({ ...s, prefs: { ...s.prefs, dispatchCap: s.prefs.dispatchCap ?? prefsLoaded.dispatchCap } }, cards);
    // What's free moves by itself, so it's read again while tasks wait.
    for (const m of new Set(pending.map((x) => limits.room!.ofTask(x.t)))) void readLoad(m, READ_MS);
    // Over a budget, pending tasks wait; what's running carries on.
    const next = launchPick(all.map((x) => x.t), s.agents, limits, holds(s, cards), now);
    for (const t of next) void launch(pending.find((x) => x.t === t)!.batchId, t);
  }
  linkIdeas();
  summarize(now);
}

/** Mount once: launches pending tasks as slots free, including those left
 *  pending when the app last quit. */
export function useBatchRunner() {
  useEffect(() => {
    let queued = false;
    const soon = () => {
      if (queued) return;
      queued = true;
      setTimeout(() => {
        queued = false;
        tick();
      }, 0);
    };
    // The cap is a pref: wait for it rather than launch past a lower one.
    void loadPrefs().then((p) => {
      prefsLoaded = p;
      soon();
    });
    let agents = getState().agents;
    const off = subscribe(() => {
      const s = getState();
      if (s.agents === agents) return;
      agents = s.agents;
      soon();
    });
    // For what the store can't signal: a new batch, Home changing, and the
    // clock (a launch cut short, a blocked task's retry).
    const sweep = setInterval(soon, 3_000);
    return () => {
      off();
      clearInterval(sweep);
    };
  }, []);
}

/** Start launching right away, e.g. just after Dispatch was pressed. */
export function kickBatches() {
  setTimeout(tick, 0);
}

/** Take batches off the board, their unstarted ideas back to start at once
 *  rather than at the next sweep; and Undo. */
export function takeOffBoard(ids: string[]) {
  ids.forEach(dismissBatch);
  kickBatches();
}

export function putBackOnBoard(ids: string[]) {
  ids.forEach(undismissBatch);
  kickBatches();
}
