// Wires the project leads (lead.ts) to the app: watches the store for each
// thread's status, its stuck flag and the PR on its branch, and sends the
// events to its project's lead through enqueue() (queue.ts), so a busy lead
// gets them, batched, when its turn ends. Nothing is watched for a project
// without a running lead, and nothing is sent while a lead is stopped. It
// also carries out the action lines in each finished lead turn (S28,
// leadActions.ts): starting tasks through Dispatch's queue, nudging threads,
// and keeping the asks for the dialogue's Yes and No.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { createAgent } from "./actions";
import { fromBefore, lineageRecord } from "./lineage";
import { allCards, homeCard, isFolderKey, saveLead, type CardLead, type ProjectCard } from "./cards";
import { isPreview, readSettings, request } from "./client";
import {
  LINE_PREFIX,
  levelLine,
  ciOf,
  cleanInstructions,
  cleanPersonality,
  carryUnknown,
  isLeadThread,
  leadEvents,
  prOf,
  leadName,
  reviewMark,
  leadState,
  runningLeads,
  startLead,
  startLeadThread,
  type LeadEvent,
  voiceChangedLine,
  type Snapshot,
} from "./lead";
import {
  ANSWERS_LOG,
  answerRules,
  askLineFor,
  DEFAULT_TOP_MODEL,
  logCounts,
  removeTopLeadWith,
  roster,
  rosterLine, rosterWith,
  topLeadPrompt,
  type LogCounts,
  type RosterEntry,
} from "./leadAsk";
import {
  answerAsk,
  askKey,
  DEFAULT_MAX_TASKS,
  leadActs,
  markActed,
  parseActions,
  replyToAct,
  runPasses,
  updateLeadActs,
  type AnswerDeps,
  type AskAction,
  type PassTarget,
} from "./leadActions";
import { watchLeadCalls } from "./leadCalls";
import { act, actLeft, claimNames, mayStill, refuseOvertaken, tellCutShort, tellReports, watchUntaken, wordsQueued } from "./leadActRunner";
import { tellTasks } from "./leadTasks";
import { allLeadIds } from "./workspaceLead";
import { answerShared, claimTurn, endTurn, handOverHeld, heardRoster, holdRoster, isMine, keepLead, noteStarted, recordOf, stillMine, yields } from "./leadBook";
import type { LeadRecord } from "./leadRecord";
import { appsOwn, inTurn, markOf, missedEvents, missEvents, newsFor, newsLeft, othersTold, projectLead, send, tell, tellNews, watchHeldWakes } from "./leadTell";
import { mergeAsked } from "./leadMergeRunner";
import { OVERTAKEN, turnOf, type ToAct } from "./leadTurns";
import { DEFAULT_LEVEL, levelName, levelOf, type LeadLevel } from "./leadLevel";
import type { LeadPet } from "./leadChat";
import { changeLeadRun, newLeadRun, type LeadRun } from "./leadModel";
import { settingsFor } from "./settingsFor";
import { checkVerdict, closeThread, onVerdicts, safeMark } from "./verdicts";
import { openPreview } from "./preview";
import { followReports } from "./workerReportRunner";
import { followStarts } from "./leadStarts";
import { followLater } from "./leadLater";
import { handNow } from "./leadHandNow";
import { snapshotFrom, keepSnapshot } from "./leadSnapshot";
import { syncActs } from "./leadSharedBook";
import type { AgentKind } from "./types";
import { IS_HAND } from "../web/platform";
import { logHandoff } from "./traffic";
import { heldFinishes } from "./leadFinishedRunner";
import { isAssistant } from "./assistant";
import { isChats } from "./chats";
import { allLanded } from "./landed";
import { carriedQuestions } from "./leadDesk";
import { handOver, nameHere, noteDid, rulesTold, standing } from "./leadDeskStore";
import { savePrefs, type TopLead } from "./theme";
import { flash, getState, leadThreads, subscribe, type State } from "./store";
import { stallEvents, stallsPaused, stallsTold } from "./stallNews";
import { loadStuck, type StuckEntries } from "./stuck";
import { loadReviews, type ReviewRecords } from "./review";
export { projectLead, tell };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Each thread as the leads watch it. */
export function snapshot(s: Pick<State, "agents" | "worktrees" | "prs" | "projects" | "prefs">, stuck: StuckEntries, reviews: ReviewRecords = {}): Snapshot {
  const out: Snapshot = {};
  const rec = lineageRecord();
  const known = { ids: new Set([...leadThreads(s), ...allLeadIds({}, s.prefs)]), before: (id: string) => fromBefore(rec, id) };
  for (const a of Object.values(s.agents)) {
    const pr = s.prs[a.worktree_id];
    const raised = stuck[a.id]?.raised;
    const wt = s.worktrees[a.worktree_id];
    out[a.id] = {
      id: a.id,
      projectId: wt?.project_id ?? null,
      status: a.status,
      archived: a.archived,
      failed: raised ? `${raised.kind}:${raised.mark}` : null,
      review: reviewMark(reviews[a.id]),
      pr: prOf(pr),
      ...ciOf(pr),
      safe: safeMark(a),
      lead: isLeadThread(a, wt, wt ? s.projects[wt.project_id] : undefined, known),
    };
  }
  return out;
}

/** A running lead's old thread, archived before Restart starts a new one,
 *  so two threads never answer to the same name. */
async function retire(lead: CardLead | undefined) {
  const a = lead ? getState().agents[lead.agentId] : undefined;
  if (a && !a.archived) await request("ArchiveAgent", { id: a.id });
}

/** A lead that starts now has said nothing yet: its first turn counts from
 *  the start. */
const heardFrom = (leadId: string) => noteStarted(leadId);

type StartOn = Pick<LeadRun, "model" | "effort"> & { kind?: AgentKind };

/** What a lead in `worktree` is launched on, and how: its agent (Settings'
 *  usual one when none was picked), model and effort. */
async function starter(worktree: string, { kind: picked, model, effort }: StartOn) {
  const settings = await settingsFor(worktree, await readSettings());
  const kind = picked ?? newLeadRun(settings).kind;
  return {
    on: { kind, model, effort },
    create: (prompt: string, model: string) =>
      createAgent({ worktree, kind, settings, prompt, preset: { name: "Lead", kind, model: model || null, effort: effort || null }, select: false }),
  };
}

/** "Start a lead" (and Restart) on a project's card. `base` is the card as
 *  the dialog has it, for a project with no card saved yet. */
export async function startProjectLead(
  projectId: string,
  opts: StartOn & { notes: string; base?: ProjectCard; level?: LeadLevel; pet?: LeadPet },
): Promise<CardLead> {
  const s = getState();
  const project = s.projects[projectId];
  const main = Object.values(s.worktrees).find((w) => w.project_id === projectId && w.is_main);
  if (!project || !main) throw new Error("the project has no main checkout to run its lead in");
  const { on, create } = await starter(main.id, opts);
  const before = allCards()[projectId]?.lead;
  await retire(before);
  // A restarted lead stays the same animal, and keeps its level. A new one
  // gets what was picked before it started, else Suggest.
  const level = before ? levelOf(before) : (opts.level ?? DEFAULT_LEVEL);
  const pet = before?.pet ?? opts.pet;
  const keep = {
    ...(pet ? { pet } : {}),
    level,
    ...(before?.maxTasks ? { maxTasks: before.maxTasks } : {}),
    ...(before?.personality ? { personality: before.personality } : {}),
    ...(before?.instructions ? { instructions: before.instructions } : {}),
    ...(before ? { after: [...(before.after ?? []), before.agentId].slice(-5) } : {}),
  };
  const lead = await startLead(
    {
      project: project.name,
      path: main.path,
      notes: opts.notes,
      ...on,
      level,
      maxTasks: keep.maxTasks ?? DEFAULT_MAX_TASKS,
      personality: keep.personality,
      instructions: keep.instructions,
    },
    {
      create,
      save: (lead) => saveLead(projectId, { ...lead, ...keep }, opts.base),
    },
    [...answerRules({ name: leadName(project.name), notes: opts.notes }), carriedQuestions(standing(before?.agentId))],
  );
  heardFrom(lead.agentId);
  handOver(before?.agentId, lead.agentId);
  handOverHeld(before?.agentId, projectId);
  // Its guard comes from scopes.json (scopesRunner.ts), rewritten as the
  // new agent shows up.
  return { ...lead, ...keep };
}

// ---- the top lead (S26) ----

/** Every running project lead, by its name and main checkout. */
function currentRoster(s: Pick<State, "agents" | "projects" | "worktrees">): RosterEntry[] {
  const leads = runningLeads(allCards(), s.agents, s.projects);
  const where: Record<string, { name: string; path: string }> = {};
  for (const id of Object.keys(leads)) {
    const main = Object.values(s.worktrees).find((w) => w.project_id === id && w.is_main);
    if (main && s.projects[id]) where[id] = { name: s.projects[id].name, path: main.path };
  }
  return roster(leads, where);
}

/** Where the top lead runs when no folder was picked: Home's folder, else
 *  your home folder. */
export async function defaultTopFolder(): Promise<string> {
  const s = getState();
  const home = homeCard();
  if (home && !isFolderKey(home.key) && s.projects[home.key]) return s.projects[home.key].repo_path;
  if (home?.card.homeFolder) return home.card.homeFolder;
  if (isPreview()) return "/Users/dev";
  const { homeDir } = await import("@tauri-apps/api/path");
  return homeDir();
}

/** The main checkout of the project at `folder`, adding the folder as a
 *  project first when it isn't one. nebula only runs threads in projects,
 *  which are git folders for now. */
async function mainCheckoutAt(folder: string): Promise<{ id: string }> {
  const path = folder.replace(/\/+$/, "");
  const find = () => {
    const s = getState();
    const p = Object.values(s.projects).find((x) => x.repo_path.replace(/\/+$/, "") === path);
    return p ? Object.values(s.worktrees).find((w) => w.project_id === p.id && w.is_main) : undefined;
  };
  const known = find();
  if (known) return known;
  try {
    await request("AddProject", { path, name: null, create_missing: false });
  } catch (e) {
    const msg = errText(e);
    throw new Error(
      /not a git repository/i.test(msg) ? `nebula only runs threads in a git folder for now, and ${path} isn't one. Pick one.` : msg,
    );
  }
  const deadline = Date.now() + 15_000;
  for (;;) {
    const w = find();
    if (w) return w;
    if (Date.now() > deadline) throw new Error(`${path}'s main checkout didn't show up`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

const saveTopLead = (top: TopLead | undefined) => savePrefs({ ...getState().prefs, topLead: top });

/** The leads a new top lead's prompt listed, until its record has them: one
 *  started before another machine came in hears of that machine's leads. */
const startedWith = new Map<string, string>();

/** "Start the top lead" (and Restart) in Settings. */
export async function startTopLead(opts: StartOn & { path: string; notes: string }): Promise<CardLead> {
  const main = await mainCheckoutAt(opts.path);
  const { on, create } = await starter(main.id, opts);
  const before = getState().prefs.topLead;
  await retire(before);
  const pet = before?.pet ? { pet: before.pet } : {};
  const s = getState();
  const leads = currentRoster(s);
  const prompt = topLeadPrompt({
    path: opts.path,
    notes: opts.notes,
    leads,
    projects: Object.values(s.projects)
      .filter((p) => !isAssistant(p) && !isChats(p))
      .map((p) => ({ name: p.name, path: p.repo_path }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    vault: s.prefs.notesFolder,
  });
  return startLeadThread(
    prompt,
    { ...on, notes: opts.notes },
    {
      create,
      save: (lead) => (heardFrom(lead.agentId), rulesTold(lead.agentId), startedWith.set(lead.agentId, rosterLine(leads)), void saveTopLead({ ...lead, ...pet, path: opts.path })),
    },
    DEFAULT_TOP_MODEL,
  );
}

/** What the top lead runs on: saved, and a running top lead restarted on it. */
export function setTopLeadRun(top: TopLead, run: LeadRun) {
  const running = leadState(top, getState().agents) === "running";
  return changeLeadRun(top, run, running, {
    save: (next) => void saveTopLead(next),
    restart: async (next) => startTopLead({ path: top.path ?? (await defaultTopFolder()), ...next, notes: top.notes }),
  });
}

/** The top lead's animal, from Settings. */
export function setTopLeadPet(top: TopLead, pet: { kind: string; coat: string }) {
  return saveTopLead({ ...top, pet });
}

/** Turn the top lead off: its thread archived, then forgotten. */
export function removeTopLead() {
  const s = getState();
  return removeTopLeadWith(s.prefs.topLead, s.agents, {
    archive: (id) => request("ArchiveAgent", { id }),
    forget: () => saveTopLead(undefined),
  });
}

/** The ask line for a task starting in `projectId` now (leadAsk.ts), or
 *  null when no lead could answer it. */
export function askLineNow(projectId: string | null): string | null {
  const s = getState();
  return askLineFor(projectId, { cards: allCards(), agents: s.agents, projects: s.projects, topLead: s.prefs.topLead });
}

/** The answers log's path on disk, or null while there's none. */
async function answersLogPath(): Promise<string | null> {
  const [path] = await invoke<(string | null)[]>("resolve_paths", { candidates: [ANSWERS_LOG], cwd: null });
  return path ?? null;
}

/** Today's answers, from the log every lead appends to. */
export async function answerCounts(now = new Date()): Promise<LogCounts> {
  if (isPreview()) return logCounts((await import("./mock")).mockAnswersLog(now), now);
  const path = await answersLogPath();
  if (!path) return { answered: 0, passed: 0 };
  // Read through the preview's file commands: open_preview lets this one
  // file be read, and nothing beside it.
  await invoke("open_preview", { path });
  return logCounts(await invoke<string>("read_preview_text", { path }), now);
}

/** Open the answers log in the preview. */
export async function openAnswersLog() {
  const path = isPreview() ? "/Users/dev/.config/observatory/leads/answers.log" : await answersLogPath();
  if (!path) throw new Error("no lead has answered anything yet");
  await openPreview([path]);
}

/** What a project's lead runs on: saved, and a running lead restarted on it. */
export function setLeadRun(projectId: string, lead: CardLead, run: LeadRun) {
  const running = leadState(lead, getState().agents) === "running";
  return changeLeadRun(lead, run, running, {
    save: (next) => saveLead(projectId, next),
    restart: (next) => startProjectLead(projectId, { ...next, notes: lead.notes }),
  });
}

// ---- action lines (S28) ----

/** Leads with a turn being claimed or carried out here. */
const busy = new Set<string>();
/** Leads whose lines are being carried out here. */
export const underWay = () => busy.size;

/** Each running lead's finished turn, acted on once, by the one copy of the
 *  app that holds the lead (leadRecord.ts). The top lead acts only through
 *  project leads: its PASS lines go on to them, and its other action lines
 *  are refused. */
function actOnTurns(again: () => void) {
  const s = getState();
  const top = s.prefs.topLead?.agentId;
  // The top lead's lines go to leads on any machine: a serve leaves it to an app.
  const ids = [...Object.values(runningLeads(allCards(), s.agents, s.projects)), ...(top && !IS_HAND ? [top] : [])];
  for (const leadId of ids) {
    if (!s.agents[leadId]) continue;
    keepLead(leadId, again, () => {
      flash(`${s.agents[leadId].name}'s machine runs an older Observatory: update it there, and what the lead asked for is carried out then`);
      void tell(leadId, [`${LINE_PREFIX}your machine runs an older Observatory that can't keep a record of what was carried out. Your action lines wait until it's updated`]);
    }, othersTold);
    const record = recordOf(leadId);
    if (!record || !isMine(leadId) || busy.has(leadId)) continue;
    if (record.doing) {
      void tellCutShort(leadId, record.doing).then((settled) => settled && again());
      continue;
    }
    // Words of yours on their way to it come first: once it has them, what
    // it wrote before is overtaken.
    if (!found(leadId, record) || wordsQueued(leadId)) continue;
    busy.add(leadId);
    void carry(leadId, leadId === top).then((went) => {
      busy.delete(leadId);
      if (went) again();
    });
  }
}

/** What a lead's record says is still to act on. */
const found = (leadId: string, r: LeadRecord) => replyToAct(getState().agents[leadId], turnOf(leadId), r.acted ?? undefined, leadActs().levelAt[leadId], r.since);

/** Claim a lead's turn and carry it out. False when it couldn't be claimed. */
async function carry(leadId: string, top: boolean): Promise<boolean> {
  // Everything done for it by any copy is counted, and what you've said to an
  // app is known, or it waits. Out of reach: it's still there to claim then.
  const ready = await Promise.resolve(top || syncActs(leadId)).then(() => handNow()?.refresh()).then(() => !wordsQueued(leadId), () => false);
  if (!ready) return false;
  const turn = await claimTurn(leadId, (r) => found(leadId, r), claimNames).catch(() => null);
  if (!turn) return false;
  markActed(leadId, turn.n, turn.at);
  try {
    const mine = projectLead(leadId);
    if (top) await passOn(leadId, turn);
    else if (mine) await act(leadId, mine.projectId, turn);
  } catch (e) {
    flash(top ? `The top lead's PASS didn't go: ${errText(e)}` : `The lead's actions didn't go: ${errText(e)}`);
  } finally {
    await endTurn(leadId, turn);
  }
  return true;
}

/** The top lead's PASS lines, forwarded to each project's lead; its other
 *  action lines are refused. */
async function passOn(topId: string, turn: ToAct) {
  const { texts, overtaken } = turn;
  const s = getState();
  const targets: PassTarget[] = Object.entries(allCards()).flatMap(([projectId, card]) => {
    const p = s.projects[projectId];
    if (!card.lead || !p) return [];
    return [{ project: p.name, agentId: card.lead.agentId, running: leadState(card.lead, s.agents) === "running", level: levelOf(card.lead) }];
  });
  const reports = await runPasses(texts.flatMap(parseActions), targets, async (agentId, line) => {
    if (!(await stillMine(topId, turn))) throw new Error(OVERTAKEN.taken);
    await tell(agentId, [line]);
    void logHandoff({ from: topId, to: agentId, text: line });
  });
  // Passed on is nothing to act on: only a refusal wakes it.
  await tellReports(topId, [...refuseOvertaken(overtaken), ...reports]);
}

/** Yes or No on a lead's ASK row in the dialogue. */
export function answerLeadAsk(leadId: string, n: number, ask: AskAction, yes: boolean, at?: number) {
  const mine = projectLead(leadId);
  const key = askKey(leadId, n, ask, at);
  const deps: AnswerDeps = {
    merge: async (number) => {
      if (!mine) throw new Error("that lead isn't running its project any more");
      await mergeAsked(mine.projectId, number);
    },
    archive: (agentId) => {
      const a = getState().agents[agentId];
      if (!a) throw new Error("that thread is gone");
      return closeThread(a);
    },
    tell: (line) => (noteDid(leadId, [line]), tell(leadId, [line])),
  };
  return answerShared(leadId, key, () => answerAsk(key, ask, yes, deps));
}

/** The lead's level, from Settings or its card: saved (which updates its
 *  guard, through scopes.json), and a running lead told what it may do now, from its next reply on. */
export function setLeadLevel(projectId: string, lead: CardLead, level: LeadLevel) {
  const { acts: _was, ...rest } = lead;
  const next = { ...rest, level };
  saveLead(projectId, next);
  const id = lead.agentId;
  // Noted for one that's stopped too: it goes by it once it's back. What it said before now isn't acted on, in a turn under way too.
  const at = Math.max(Date.now(), (leadActs().levels[id]?.at ?? 0) + 1);
  updateLeadActs((x) => ({ levelAt: { ...x.levelAt, [id]: Math.floor(Date.now() / 1000) }, levels: { ...x.levels, [id]: { level, at } } }));
  void syncActs(id).catch(() => {});
  if (leadState(lead, getState().agents) === "running") void tell(id, [levelLine(level, lead.maxTasks ?? DEFAULT_MAX_TASKS)]);
  void import("./leadHandNote").then((m) => m.tellLevel(projectId));
}

/** A flash for a level change. */
export const levelFlash = (project: string, level: LeadLevel) => `${leadName(project)} is at ${levelName(level)} now`;

/** A lead's personality or instructions, from Settings or its chat. Saved
 *  for its next start (in its prompt, after the app's rules); a running lead
 *  is also told the new text now. The same text again does nothing. */
export function setLeadVoice(projectId: string, given: CardLead, what: "personality" | "instructions", text: string): boolean {
  // The card as saved now: a field saved a moment ago isn't lost.
  const lead = allCards()[projectId]?.lead ?? given;
  const next = what === "personality" ? cleanPersonality(text) : cleanInstructions(text);
  const was = what === "personality" ? cleanPersonality(lead.personality) : cleanInstructions(lead.instructions);
  if (next === was) return false;
  const { [what]: _old, ...rest } = lead;
  saveLead(projectId, next ? { ...rest, [what]: next } : rest);
  if (leadState(lead, getState().agents) === "running") void tell(lead.agentId, [voiceChangedLine(what, next)]);
  return true;
}

/** How many of the lead's tasks may run at once. */
export function setLeadMaxTasks(projectId: string, lead: CardLead, max: number) {
  if (!Number.isFinite(max) || max < 1) return;
  saveLead(projectId, { ...lead, maxTasks: Math.floor(max) });
}

/** Mount once. */
export function useLeadRunner() {
  useEffect(() => {
    nameHere(() => handNow()?.name ?? (getState().prefs.machineName?.trim() || "your Mac"));
    // A serve's copy goes on from where the one before it was.
    const kept = snapshotFrom();
    let before: Snapshot | null = kept?.threads ?? null;
    let since = kept?.at;
    newsLeft();
    // Good news that waited out its two minutes wakes the lead (leadSettle.ts).
    watchHeldWakes();
    watchUntaken();
    let seen: { agents: State["agents"]; prs: State["prs"]; stuck: StuckEntries; reviews: ReviewRecords; verdicts: number } | null = null;
    // Bumped when a verdict is read, which the store doesn't signal.
    let verdicts = 0;
    const tick = () => {
      const s = getState();
      if (!s.loaded || s.link.state !== "connected") return stallsPaused();
      // The top lead hears which leads run with its next message, once every
      // machine's threads are in: one still connecting hasn't lost its leads.
      const top = s.prefs.topLead;
      if (top && s.agents[top.agentId]?.archived === false) {
        const first = startedWith.get(top.agentId);
        if (first) holdRoster(top.agentId, first) && startedWith.delete(top.agentId);
        else if (allLanded(s)) holdRoster(top.agentId, rosterLine(currentRoster(s)));
        else if (heardRoster(top.agentId)) holdRoster(top.agentId, rosterWith(heardRoster(top.agentId)!, currentRoster(s)));
      }
      const running = runningLeads(allCards(), s.agents, s.projects);
      for (const [id, lead] of Object.entries(running)) if (isMine(lead)) tellTasks(s, lead, id);
      // S28: what each finished lead turn says to do, and how the tasks
      // leads started are getting on.
      actOnTurns(tick);
      followStarts();
      followReports(tellNews);
      followLater({ mac: actLeft, may: mayStill });
      // Told by the copy that holds the lead, not by each that's open.
      // A serve sees only its own machine: an app tells its leads of a
      // thread cut off on another.
      const elsewhere = (threadId: string, leadId: string) => yields(leadId) && (s.machineOf[threadId] ?? null) !== (s.machineOf[leadId] ?? null);
      for (const [leadId, stalls] of stallEvents(s, running, Date.now(), (id, lead) => isMine(lead) || elsewhere(id, lead)))
        void inTurn(leadId, () =>
          send(leadId, stalls, !isMine(leadId)).then(
            (went) => stallsTold(getState(), stalls, went ? "went" : "stopped"),
            (e) => {
              stallsTold(getState(), stalls, "failed");
              throw e;
            },
          ),
        );
      for (const e of heldFinishes()) if (isMine(e.leadId)) void inTurn(e.leadId, () => send(e.leadId, [e]));
      for (const [leadId, list] of missedEvents()) void inTurn(leadId, () => send(leadId, list, !isMine(leadId)));
      const stuck = loadStuck();
      const reviews = loadReviews();
      // A lead hears when a thread says ✅ Safe to close: read the verdicts
      // of the threads it's watching as they come to rest.
      const watched = runningLeads(allCards(), s.agents, s.projects);
      for (const a of Object.values(s.agents))
        if (a.status === "finished" && !a.archived && watched[s.worktrees[a.worktree_id]?.project_id ?? ""]) checkVerdict(a);
      if (seen && seen.agents === s.agents && seen.prs === s.prs && seen.stuck === stuck && seen.reviews === reviews && seen.verdicts === verdicts)
        return;
      seen = { agents: s.agents, prs: s.prs, stuck, reviews, verdicts };
      const after = snapshot(s, stuck, reviews);
      // The top lead is in some project's folder, but it isn't one of its tasks.
      if (top) delete after[top.agentId];
      const events = before ? leadEvents(before, after, runningLeads(allCards(), s.agents, s.projects)) : [];
      before = carryUnknown(before ?? {}, after);
      // The first look tells of what came since that one last looked.
      const at = since ?? Date.now();
      since = undefined;
      const byLead = new Map<string, LeadEvent[]>();
      for (const e of events) byLead.set(e.leadId, [...(byLead.get(e.leadId) ?? []), { ...e, mark: markOf(s, e), at }]);
      for (const [leadId, news] of byLead) newsFor(leadId, news);
      keepSnapshot(before);
      for (const [leadId, news] of byLead) {
        const own = isMine(leadId) ? [] : news.filter((e) => appsOwn(leadId, e));
        if (isMine(leadId)) void inTurn(leadId, () => send(leadId, news));
        else missEvents(leadId, news.filter((e) => !own.includes(e)));
        if (own.length) void inTurn(leadId, () => send(leadId, own, true));
      }
    };
    const off = subscribe(tick);
    const offCalls = watchLeadCalls(tick);
    const offVerdicts = onVerdicts(() => {
      verdicts++;
      tick();
    });
    // Stuck flags and reviews are kept outside the store: look now and then.
    const timer = setInterval(tick, 5_000);
    return () => {
      off();
      offCalls();
      offVerdicts();
      clearInterval(timer);
    };
  }, []);
}
