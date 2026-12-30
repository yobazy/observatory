// Carries out the action lines in a lead's finished turn (S28): leadTurns.ts
// says which, leadActions.ts decides them one by one, and this wires each to
// the app. From leadRunner.ts's tick.
import { invoke } from "@tauri-apps/api/core";
import { worktreeName } from "./branches";
import { addBatch, allBatches, dropBatch, newTaskBatch } from "./batch";
import { holdOn, holds, holdText } from "./budgetHold";
import { allCards } from "./cards";
import { holdsPrWork } from "./autoclean";
import { cleanUp } from "./prs";
import { gitKeeps } from "./cleanupRunner";
import { isPreview } from "./client";
import { waitsNow } from "./launchRoom";
import { LINE_PREFIX, leadName } from "./lead";
import { handNow } from "./leadHandNow";
import { leaveForMac } from "./leadLater";
import { HOST, patchTask, syncActs } from "./leadSharedBook";
import { nudgeAt, taskAt, type Later } from "./leadShared";
import { IS_HAND } from "../web/platform";
import {
  actionName,
  decide,
  DEFAULT_MAX_TASKS,
  leadActs,
  nudgesWithin,
  parseActions,
  reportLine,
  runActions,
  startedState,
  tasksOf,
  updateLeadActs,
  type DecideContext,
  type LeadAction,
  type LeadTask,
  type Report,
} from "./leadActions";
import { clearClaim, endedHere, holdLines, isMine, noteEnded, recordOf, shareAsks, stillMine } from "./leadBook";
import { deskRecord, noteDid } from "./leadDeskStore";
import { namedIn } from "./leadQuiet";
import type { Doing } from "./leadRecord";
import { levelOf } from "./leadLevel";
import { askableForLead, mergeForLead } from "./leadMergeRunner";
import { archiveChecks, archiveForLead, fileReport, observatoryLead, threadsFor } from "./leadReportRunner";
import { readLog } from "./leadCalls";
import { turnReplies } from "./leadChat";
import { tell } from "./leadRunner";
import { heirOf } from "./leadTell";
import { OVERTAKEN, type ToAct } from "./leadTurns";
import { reportWakes, splitHeld } from "./leadWake";
import { placesOf } from "./leadTasks";
import { worktreeFacts } from "./leadWorktrees";
import { byLead } from "./lineage";
import { readLoad } from "./machineLoadWatch";
import { asleepWith, enqueue, limitHeld, onUntaken, waitingFrom } from "./queue";
import { notTaken } from "./reviewFailedRunner";
import { getState, type State } from "./store";
import { openAsk, sendReply } from "./workerReportRunner";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What came of a lead's action lines: logged on its desk, and sent to it
 *  now only when there's something in it to act on. */
export function tellReports(leadId: string, reports: Report[], quiet = false) {
  const lines = reports.map(reportLine);
  noteDid(leadId, lines);
  // Gone, not mistyped: a thread or a branch its own lines name, or a task it started.
  const named = namedIn([...deskRecord(leadId).did.map((d) => d.line), ...(recordOf(leadId)?.held ?? [])]);
  const knew = { thread: (id: string) => named.threads.has(id) || leadActs().tasks.some((t) => t.leadId === leadId && t.agentId === id), branch: (b: string) => named.branches.has(b) };
  if (!quiet && reports.some((r) => reportWakes(r, knew))) return tell(leadId, lines);
  return holdLines(leadId, lines);
}

/** A nudge or answer its thread didn't take: its lead hears why. */
export const watchUntaken = () =>
  onUntaken((a, item, why, dropped) => {
    // A lead knows of a thread it archived; nobody knows of a review's words.
    if (notTaken(a, item, why) || dropped) return;
    const leadId = heirOf(item.from!) ?? item.from!;
    const line = `${LINE_PREFIX}not taken: your message to ${a.name} (agent ${a.id}): ${why}`;
    noteDid(leadId, [line]);
    void tell(leadId, [line]);
  });

/** The lines something overtook, refused with what. */
export const refuseOvertaken = (late: ToAct["overtaken"]): Report[] =>
  late.flatMap(({ text, by }) => parseActions(text).map((action): Report => ({ kind: "refused", action, reason: OVERTAKEN[by] })));

/** The lead's started tasks with where each is now. */
export function startedTasks(projectId: string, s: Pick<State, "agents" | "worktrees" | "prs" | "loaded"> = getState()) {
  const batches = allBatches();
  return tasksOf(projectId).map((rec) => {
    // One in another copy's Dispatch is where that copy last said.
    const task = batches.find((b) => b.id === rec.batchId)?.tasks.find((t) => t.id === rec.taskId) ?? (rec.host && rec.host !== HOST ? taskAt(rec, Date.now()) : undefined);
    const agentId = rec.agentId ?? task?.agentId;
    const agent = agentId ? s.agents[agentId] : undefined;
    const p = agent ? s.prs[agent.worktree_id] : undefined;
    return { rec, agent, ...startedState(task, agent, p?.kind === "found" ? p.pr : null, { loaded: s.loaded }) };
  });
}

/** Launches are held now, and why (budgetHold.ts), for a task in `projectId`. */
function holdNow(projectId: string): string | null {
  const hold = holdOn(
    { state: "pending", target: "project", projectId } as Parameters<typeof holdOn>[0],
    holds(getState(), allCards()),
  );
  return hold ? holdText(hold) : null;
}

/** The project's worktree at a path, or by name when its path isn't known. */
function worktreeAt(projectId: string, where: string) {
  const mine = Object.values(getState().worktrees).filter((w) => w.project_id === projectId && !w.is_main);
  const wt = mine.find((w) => w.path.replace(/\/+$/, "") === where) ?? mine.find((w) => worktreeName(w) === where);
  if (!wt) throw new Error(`no worktree on ${where} in this project`);
  return wt;
}

const OLDER = "the project's machine runs an older Observatory that can't check GitHub for its work; tell the user to update it there";

/** Ask GitHub whether a worktree's work has landed; the commit it was asked
 *  about, or throws with why not. */
async function landed(projectId: string, where: string): Promise<string> {
  const wt = worktreeAt(projectId, where);
  if (isPreview()) throw new Error("its PR hasn't merged");
  const got = await invoke<{ head: string; refusal?: string | null }>("gh_worktree_landed", { path: wt.path }).catch((e) => {
    throw new Error(/not available on the web yet/.test(errText(e)) ? OLDER : `couldn't check whether its work has merged: ${errText(e)}`);
  });
  // The machine decides (gh/landed.rs), as it does for its own clean up; one from before it did only gave the facts.
  if (got.refusal === undefined) throw new Error(OLDER);
  if (got.refusal) throw new Error(got.refusal);
  return got.head;
}

/** Remove a worktree whose work landed at `head` (asked of GitHub; unset:
 *  the app's own record says so), after git's last word: still at that
 *  commit, with nothing uncommitted or half done. Asked again once the
 *  project's archive script has run, as is `may`: a thread can go to work
 *  there meanwhile, and git lets a clean checkout go with new commits. */
async function remove(projectId: string, where: string, head: string | undefined, may: () => Promise<string | null>) {
  const s = getState();
  const wt = worktreeAt(projectId, where);
  const g = s.git[wt.id];
  const at = head ?? (g && !("error" in g) ? g.head : null);
  if (!at) throw new Error("git didn't say which commit it's at");
  const keeps = async () => (await gitKeeps(wt, { head: at, merged: true, anyLocalFiles: false })) ?? (await may());
  const keep = await keeps();
  if (keep) throw new Error(keep);
  const pr = s.prs[wt.id];
  // Its branch is forced away only when that commit is known to have landed;
  // in main, git needs no force.
  const landed = head !== undefined || (pr?.kind === "found" && pr.pr.state === "merged" && holdsPrWork(pr.pr, at));
  await cleanUp(wt, false, landed, `${leadName(s.projects[projectId]?.name ?? "")} removed ${worktreeName(wt)}, whose work has merged`, { at, last: keeps });
  // Its threads went with it, on purpose: none of them is lost.
  updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.agentId && s.agents[t.agentId]?.worktree_id === wt.id ? { ...t, closed: true } : t)) }));
}

const cutting = new Set<string>();
/** When a lead that couldn't be told is tried again. */
const cutAgain = new Map<string, number>();
/** A lead whose lines were being carried out by a copy of the app that's
 *  gone hears that nobody saw how they went. None of them is run again, and
 *  nothing else is carried out until it has been told. True once that's
 *  settled. */
export async function tellCutShort(leadId: string, d: Doing): Promise<boolean> {
  if (cutting.has(leadId) || (cutAgain.get(leadId) ?? 0) > Date.now()) return false;
  cutting.add(leadId);
  try {
    if (!endedHere(leadId, d)) {
      const waits = waitingFrom(leadId).map((a) => `${a.name} (agent ${a.id})`);
      const kept = waits.length ? `. Your ${waits.length === 1 ? "message" : "messages"} to ${waits.join(", ")} ${waits.length === 1 ? "is" : "are"} kept and will go in: don't write ${waits.length === 1 ? "it" : "those"} again` : "";
      const said = `${LINE_PREFIX}Observatory restarted while carrying out ${d.names.join(", ")}: it can't tell which of them went through, so it won't run them again. Check, and write again any that still hold${kept}`;
      if (!(await tell(leadId, [said]))) {
        cutAgain.set(leadId, Date.now() + 60_000);
        return false;
      }
      noteDid(leadId, [said]);
      noteEnded(leadId, d);
    }
    return await clearClaim(leadId, d);
  } finally {
    cutting.delete(leadId);
  }
}

/** Leads whose last turn's refusals were all lines that couldn't be read. */
const misread = new Set<string>();

/** Why a lead's lines aren't carried out any more, though they were when its
 *  turn was read: it was stopped since, or written to. Its log is read each
 *  time: its status can lag what it was told, and a Codex one's time doesn't
 *  move with it. */
async function overtakenNow(leadId: string, turn: Pick<ToAct, "n" | "at">, still: () => Promise<boolean>): Promise<string | null> {
  const { n, at } = turn;
  const hand = handNow();
  if (hand) {
    const heard = await hand.refresh().then(() => true, () => false);
    if (!heard) return "Observatory couldn't read what your apps say since; write it again if it still holds";
    if (!Object.values(allCards()).some((c) => c.lead?.agentId === leadId)) return `${hand.name} stopped acting for you partway; write it again if it still holds`;
  }
  const lead = getState().agents[leadId];
  if (!lead || lead.archived) return "this lead was stopped";
  if (wordsQueued(leadId)) return OVERTAKEN.words;
  for (let tries = 0; tries < 4; tries++) {
    if (tries) await new Promise((r) => setTimeout(r, 300));
    const entries = (await readLog(lead).catch(() => null))?.entries;
    // At work again with nothing after its reply: what set it going is
    // still on its way to the log.
    if (!entries || (lead.status === "running" && !entries.some((e) => e.n > n))) continue;
    const reply = turnReplies(entries).find((r) => r.n === n && r.at === at);
    // Its session started over since: what it was told is gone with it.
    if (!reply) break;
    const { since } = reply;
    if (since === "words" || since === "stopped") return OVERTAKEN[since];
    // Last, right before it's done: reading the log can take long enough for
    // another copy to have taken over.
    return (await still()) ? null : OVERTAKEN.taken;
  }
  return "Observatory couldn't read what you were told since; write it again if it still holds";
}

/** Words of yours wait in the lead's queue, here or in an app. */
export const wordsQueued = (leadId: string) => !!handNow()?.words(leadId) || !!getState().queue[leadId]?.some((q) => splitHeld(q.text).words.trim());

/** The actions in a turn, by name, for its claim: what's said of them if this
 *  copy goes while carrying them out. */
export const claimNames = (t: ToAct): string[] => [...t.overtaken.map((o) => o.text), ...t.texts].flatMap(parseActions).map(actionName);

/** Carry out the action lines in a lead's turn, claimed first (leadBook.ts). */
export async function act(leadId: string, projectId: string, turn: ToAct) {
  const { n, at, texts, overtaken } = turn;
  const actions = texts.flatMap(parseActions);
  const late = refuseOvertaken(overtaken);
  if (!actions.length) {
    misread.delete(leadId);
    if (late.length) await tellReports(leadId, late);
    return;
  }
  try {
    const done = await carryOut(leadId, projectId, turn, actions, () => stillMine(leadId, turn));
    const outcome = { n, at, lines: done.lines, asks: done.asks };
    updateLeadActs((x) => ({ outcomes: { ...x.outcomes, [leadId]: outcome }, history: [...x.history, { ...outcome, leadId }] }));
    if (done.asks.length) await shareAsks(leadId, outcome);
    const reports = [...late, ...done.reports];
    // Its second turn in a row of nothing but lines that can't be read isn't
    // woken for: it and the app would go on answering each other.
    const unread = reports.length > 0 && reports.every((r) => r.kind === "refused" && r.action.kind === "unread");
    const again = unread && misread.has(leadId);
    if (unread) misread.add(leadId);
    else misread.delete(leadId);
    await tellReports(leadId, reports, again);
    // The next to hold the lead counts what was done here.
    await syncActs(leadId).catch(() => {});
  } catch (e) {
    await tell(leadId, [`${LINE_PREFIX}couldn't carry out your last action lines: ${errText(e)}. Check what went through before you write them again.`]);
    throw e;
  }
}

const levelMoved = (leadId: string, at: number) => ((leadActs().levelAt[leadId] ?? 0) >= at ? OVERTAKEN.level : null);
/** Why a held ARCHIVE isn't to go ahead any more: its lead's level was changed
 *  since, or you've said something to it. */
export const mayStill = async (l: Extract<Later, { kind: "archive" }>) => levelMoved(l.leadId, l.at) ?? (await overtakenNow(l.leadId, l, async () => isMine(l.leadId)));

/** A line a serve left for the Mac, carried out here: by its level and limits
 *  as they are now, and not once you've said something to the lead since. */
export async function actLeft(leadId: string, l: Extract<Later, { kind: "mac" }>, still: () => Promise<boolean>): Promise<Report[]> {
  const reason = levelMoved(leadId, l.at);
  if (reason) return [{ kind: "refused", action: l.action, reason }];
  return (await carryOut(leadId, l.projectId, l, [l.action], still)).reports;
}

const NOT_NOTED = "it couldn't be noted on your machine first, so it wasn't done; write it again";

/** Decide each action and carry it out. `still` says whether this copy may
 *  go on, asked last before each. */
async function carryOut(leadId: string, projectId: string, turn: Pick<ToAct, "n" | "at">, actions: LeadAction[], still: () => Promise<boolean>) {
  const { n, at } = turn;
  // ARCHIVE goes by each thread's reply as it is now (leadReport.ts).
  const checked = await archiveChecks(projectId, actions);
  // So a START's line says whether it waits, not that nobody has looked.
  if (actions.some((a) => a.kind === "start" || a.kind === "release")) await readLoad(getState().machineOf[projectId] ?? null, 10_000).catch(() => {});
  const context = (): DecideContext => {
    const s = getState();
    // Read for each action: its level may be lowered, or the lead
    // replaced, while the one before it is carried out.
    const card = allCards()[projectId]?.lead;
    const started = startedTasks(projectId, s);
    const waiting = started.filter((t) => !t.rec.told && t.label !== "cancelled").map((t) => t.rec.branch);
    const here = Object.values(s.worktrees).filter((w) => w.project_id === projectId);
    return {
      level: card?.agentId === leadId ? levelOf(card) : 1,
      top: false,
      leadId,
      projectId,
      running: started.filter((t) => t.busy).length,
      maxTasks: card?.maxTasks ?? DEFAULT_MAX_TASKS,
      hold: actions.some((a) => a.kind === "start") ? holdNow(projectId) : null,
      branches: new Set([...here.map((w) => worktreeName(w)), ...waiting]),
      threads: threadsFor(s, checked),
      nudges: (id) => nudgesWithin(leadActs().nudges, id),
      asked: (id) => openAsk(leadId, id),
      worktrees: worktreeFacts(s, projectId),
      // A serve sees only its own machine's leads: an app sends the rest on.
      workspaces: placesOf(s, projectId),
      reportTo: observatoryLead() ?? (IS_HAND ? { agentId: "", running: true } : null),
    };
  };
  const may = async (a: LeadAction) => {
    const stopped = await overtakenNow(leadId, turn, still);
    const d = decide(a, context());
    return stopped ?? (d.ok ? null : d.reason);
  };
  return await runActions(actions, {
    context,
    still: () => overtakenNow(leadId, turn, still),
    leave: async (a) => (IS_HAND && (a.kind === "release" || (a.kind === "report" && !observatoryLead()?.running)) ? leaveForMac(leadId, projectId, turn, a) : null),
    start: async (branch, brief) => {
      const batch = newTaskBatch({ text: brief, projectId, branch, report: true, origin: byLead(leadId) }, allCards());
      const taskId = batch.tasks[0].id;
      const mac = actions.some((a) => a.kind === "release" && a.branch === branch);
      const rec: LeadTask = { leadId, projectId, batchId: batch.id, taskId, branch, at: Date.now(), n, reports: true, replyAt: at, host: HOST, brief, ...(mac ? { mac } : {}) };
      updateLeadActs((x) => ({ tasks: [...x.tasks, rec] }));
      addBatch(batch);
      // Counted by every copy before it can start (batchRunner.ts asks too).
      const noted = await syncActs(leadId).catch(() => false);
      if (!noted && !leadActs().tasks.some((t) => t.taskId === taskId && t.launching)) {
        dropBatch(batch.id);
        patchTask(taskId, { told: true, failed: NOT_NOTED });
        throw new Error(NOT_NOTED);
      }
      void import("./batchRunner").then((m) => m.kickBatches());
      return { why: waitsNow().get(rec.taskId)?.why ?? null };
    },
    nudge: async (agentId, message) => {
      // Counted first, by every copy: one that couldn't be isn't sent.
      updateLeadActs((x) => ({ nudges: [...x.nudges, { leadId, agentId, at: nudgeAt(x.nudges, agentId, Date.now()) }] }));
      if (!(await syncActs(leadId).catch(() => false))) throw new Error(NOT_NOTED);
      const how = await enqueue(getState().agents[agentId], message, { stay: true, room: true, from: leadId });
      return how === "queued" ? (limitHeld(agentId) ?? asleepWith(agentId)) : null;
    },
    reply: (agentId, answer) => sendReply(leadId, agentId, answer),
    name: (agentId) => getState().agents[agentId]?.name ?? agentId,
    archive: (agentId) => archiveForLead(leadId, projectId, agentId, turn),
    landed: (where) => landed(projectId, where),
    remove: (where, head) => remove(projectId, where, head, () => may({ kind: "remove", branch: where, why: "" })),
    merge: (number) => mergeForLead(projectId, number, () => may({ kind: "merge", pr: number, why: "" })),
    askable: (number) => askableForLead(projectId, number),
    report: (text) => fileReport(projectId, leadId, text, tell),
  });
}
