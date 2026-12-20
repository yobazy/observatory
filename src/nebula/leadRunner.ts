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
import { createAgent, defaultKind } from "./actions";
import { fromBefore, lineageRecord } from "./lineage";
import { allCards, homeCard, isFolderKey, saveLead, type CardLead, type ProjectCard } from "./cards";
import { allBatches } from "./batch";
import { isPreview, readSettings, request } from "./client";
import {
  levelLine,
  ciOf,
  changeLeadModel,
  cleanInstructions,
  cleanPersonality,
  deliver,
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
  type LeadQueue,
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
  rosterLine,
  tellRoster,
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
  reportLine,
  runPasses,
  tasksOf,
  updateLeadActs,
  type AskAction,
  type PassTarget,
  type LeadTask,
} from "./leadActions";
import { watchLeadCalls } from "./leadCalls";
import { act, refuseOvertaken, tellCutShort, tellReports, wordsQueued } from "./leadActRunner";
import { mergeAsked } from "./leadMergeRunner";
import { turnOf, type ToAct } from "./leadTurns";
import { DEFAULT_LEVEL, levelName, levelOf, type LeadLevel } from "./leadLevel";
import type { LeadPet } from "./leadChat";
import { checkVerdict, closeThread, onVerdicts, safeMark } from "./verdicts";
import { openPreview } from "./preview";
import { editQueued, enqueue } from "./queue";
import { followReports } from "./workerReportRunner";
import { deliverLogged, logHandoff } from "./traffic";
import { lineFor } from "./leadEventLine";
import { heldFinishes, reallyFinished } from "./leadFinishedRunner";
import { carriedQuestions } from "./leadDesk";
import { handOver, holdLines, noteDid, preamble, standing, wentAlong } from "./leadDeskStore";
import { oncePerPr, wakes, type Minding } from "./leadWake";
import { savePrefs, type TopLead } from "./theme";
import { flash, getState, leadThreads, subscribe, type State } from "./store";
import { stallEvents, stallsPaused, stallsTold } from "./stallNews";
import { loadStuck, type StuckEntries } from "./stuck";
import { loadReviews, type ReviewRecords } from "./review";
import type { Agent } from "./types";

/** How long after a nudge a lead still waits to hear from the thread. */
const MINDED_MS = 24 * 60 * 60_000;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Each thread as the leads watch it. */
export function snapshot(s: Pick<State, "agents" | "worktrees" | "prs" | "projects" | "prefs">, stuck: StuckEntries, reviews: ReviewRecords = {}): Snapshot {
  const out: Snapshot = {};
  const rec = lineageRecord();
  const known = { ids: leadThreads(s), before: (id: string) => fromBefore(rec, id) };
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

/** One send at a time per lead, so a line can't race the one before it. */
const chains = new Map<string, Promise<unknown>>();
function inTurn(leadId: string, job: () => Promise<unknown>) {
  const next = (chains.get(leadId) ?? Promise.resolve()).then(job).catch((e) => flash(`Couldn't tell the lead: ${errText(e)}`));
  chains.set(leadId, next);
  return next;
}

/** A lead's side of queue.ts, for deliver(). */
function leadQueue(leadId: string, lead: Agent): LeadQueue {
  return {
    last: () => {
      const q = getState().queue[leadId] ?? [];
      return q[q.length - 1] ?? null;
    },
    enqueue: (text) => enqueue(getState().agents[leadId] ?? lead, text, { stay: true }),
    edit: (id, text) => editQueued(leadId, id, text),
  };
}

/** Tell a lead of events. False when it was stopped meanwhile, so nothing went. */
async function send(leadId: string, all: LeadEvent[]) {
  const started = tasksOf(getState().worktrees[getState().agents[leadId]?.worktree_id ?? ""]?.project_id ?? "");
  const since = Date.now() - MINDED_MS;
  const minding: Minding = {
    started: (id) => started.some((t) => t.agentId === id),
    nudged: (id) => leadActs().nudges.some((n) => n.leadId === leadId && n.agentId === id && n.at >= since),
  };
  const events = oncePerPr(await reallyFinished(all));
  const lines = await Promise.all(events.map((e) => lineFor(e).catch(() => null)));
  const items = events.flatMap((e, i) => (lines[i] ? [{ from: e.threadId, line: lines[i], now: wakes(e, minding) }] : []));
  const lead = getState().agents[leadId];
  // Stopped meanwhile: nothing goes.
  if (!lead || lead.archived) return false;
  // What the desk already shows waits for the next line it must act on (S150).
  holdLines(leadId, items.filter((i) => !i.now).map((i) => i.line));
  const going = items.filter((i) => i.now);
  if (!going.length) return true;
  const first = preamble(leadId);
  // Each line goes in the traffic log too (S39), from its thread.
  await deliverLogged(leadId, [...first.map((line) => ({ from: null, line })), ...going], leadQueue(leadId, lead));
  wentAlong(leadId, first);
  return true;
}

/** A running lead's old thread, archived before Restart starts a new one,
 *  so two threads never answer to the same name. */
async function retire(lead: CardLead | undefined) {
  const a = lead ? getState().agents[lead.agentId] : undefined;
  if (a && !a.archived) await request("ArchiveAgent", { id: a.id });
}

/** A lead that starts now has said nothing yet: its first turn counts from
 *  the start. A minute back, for a machine whose clock is behind. */
const heardFrom = (leadId: string) => markActed(leadId, -1, Math.floor(Date.now() / 1000) - 60);

/** "Start a lead" (and Restart) on a project's card. `base` is the card as
 *  the dialog has it, for a project with no card saved yet. */
export async function startProjectLead(
  projectId: string,
  opts: { model: string; notes: string; base?: ProjectCard; level?: LeadLevel; pet?: LeadPet },
): Promise<CardLead> {
  const s = getState();
  const project = s.projects[projectId];
  const main = Object.values(s.worktrees).find((w) => w.project_id === projectId && w.is_main);
  if (!project || !main) throw new Error("the project has no main checkout to run its lead in");
  const settings = await readSettings();
  const kind = defaultKind(settings);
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
  };
  const lead = await startLead(
    {
      project: project.name,
      path: main.path,
      notes: opts.notes,
      model: opts.model,
      level,
      maxTasks: keep.maxTasks ?? DEFAULT_MAX_TASKS,
      personality: keep.personality,
      instructions: keep.instructions,
    },
    {
      create: (prompt, model) =>
        createAgent({ worktree: main.id, kind, settings, prompt, preset: { name: "Lead", kind, model }, select: false }),
      save: (lead) => saveLead(projectId, { ...lead, ...keep }, opts.base),
    },
    [...answerRules({ name: leadName(project.name), notes: opts.notes }), carriedQuestions(standing(before?.agentId))],
  );
  heardFrom(lead.agentId);
  handOver(before?.agentId, lead.agentId);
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

/** "Start the top lead" (and Restart) in Settings. */
export async function startTopLead(opts: { path: string; model: string; notes: string }): Promise<CardLead> {
  const main = await mainCheckoutAt(opts.path);
  const settings = await readSettings();
  const kind = defaultKind(settings);
  const before = getState().prefs.topLead;
  await retire(before);
  const pet = before?.pet ? { pet: before.pet } : {};
  const s = getState();
  const prompt = topLeadPrompt({
    path: opts.path,
    notes: opts.notes,
    leads: currentRoster(s),
    projects: Object.values(s.projects)
      .map((p) => ({ name: p.name, path: p.repo_path }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    vault: s.prefs.notesFolder,
  });
  return startLeadThread(
    prompt,
    { model: opts.model, notes: opts.notes },
    {
      create: (text, model) =>
        createAgent({ worktree: main.id, kind, settings, prompt: text, preset: { name: "Lead", kind, model }, select: false }),
      save: (lead) => (heardFrom(lead.agentId), void saveTopLead({ ...lead, ...pet, path: opts.path })),
    },
    DEFAULT_TOP_MODEL,
  );
}

/** The top lead's model field: saved, and a running top lead restarted on it. */
export function setTopLeadModel(top: TopLead, model: string) {
  const running = leadState(top, getState().agents) === "running";
  return changeLeadModel(top, model, running, {
    save: (next) => void saveTopLead({ ...next, path: top.path }),
    restart: async (next) => startTopLead({ path: top.path ?? (await defaultTopFolder()), model: next, notes: top.notes }),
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

/** The model field on a card with a lead: saved, and a running lead
 *  restarted on it. */
export function setLeadModel(projectId: string, lead: CardLead, model: string) {
  const running = leadState(lead, getState().agents) === "running";
  return changeLeadModel(lead, model, running, {
    save: (next) => saveLead(projectId, next),
    restart: (next) => startProjectLead(projectId, { model: next, notes: lead.notes }),
  });
}

// ---- action lines (S28) ----

/** Send lines to a lead, batched with its other [observatory] lines and,
 *  for a project's lead, whatever was held for its next wake (S150). True
 *  once they've gone or wait in its queue; a failure is flashed. */
export function tell(leadId: string, lines: string[]): Promise<unknown> {
  if (!lines.length) return Promise.resolve(true);
  return inTurn(leadId, async () => {
    const lead = getState().agents[leadId];
    if (!lead || lead.archived) return false;
    const first = projectLead(leadId) ? preamble(leadId) : [];
    await deliver([...first, ...lines], leadQueue(leadId, lead));
    wentAlong(leadId, first);
    return true;
  });
}

/** The project a lead runs for, and its card's lead, or null for the top
 *  lead and anything else. */
export function projectLead(leadId: string): { projectId: string; lead: CardLead } | null {
  for (const [projectId, card] of Object.entries(allCards())) if (card.lead?.agentId === leadId) return { projectId, lead: card.lead };
  return null;
}

/** Lead-started tasks that have launched (or failed to) since last told. */
function followStarts() {
  const batches = allBatches();
  const s = getState();
  for (const rec of leadActs().tasks) {
    if (rec.told) continue;
    const task = batches.find((b) => b.id === rec.batchId)?.tasks.find((t) => t.id === rec.taskId);
    const mark = (patch: Partial<LeadTask>) =>
      updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.taskId === rec.taskId ? { ...t, ...patch, told: true } : t)) }));
    if (!task) {
      mark({});
      void tellReports(rec.leadId, [{ kind: "refused", action: { kind: "start", branch: rec.branch, brief: "" }, reason: "it was taken off the Dispatch board" }]);
    } else if (task.state === "failed") {
      mark({});
      void tellReports(rec.leadId, [{ kind: "refused", action: { kind: "start", branch: rec.branch, brief: "" }, reason: task.note ?? "its launch failed" }]);
    } else if (task.state === "launched" && task.agentId) {
      const agent = s.agents[task.agentId];
      // The branch it got: a name already taken gets a suffix.
      const branch = (agent && s.worktrees[agent.worktree_id]?.branch) || rec.branch;
      mark({ agentId: task.agentId, branch });
      void tellReports(rec.leadId, [{ kind: "started", branch, agentId: task.agentId }]);
    }
  }
}

/** Each running lead's finished turn, acted on once. The top lead acts
 *  only through project leads: its PASS lines go on to them, and its other
 *  action lines are refused. */
function actOnTurns() {
  const s = getState();
  const { acted, actedAt, levelAt } = leadActs();
  const top = s.prefs.topLead?.agentId;
  const ids = [...Object.values(runningLeads(allCards(), s.agents, s.projects)), ...(top ? [top] : [])];
  for (const leadId of ids) {
    const last = acted[leadId] === undefined ? undefined : { n: acted[leadId], at: actedAt[leadId] };
    const turn = replyToAct(s.agents[leadId], turnOf(leadId), last, levelAt[leadId]);
    if (!turn) continue;
    // Words of yours on their way to it come first: once it has them, what
    // it wrote before is overtaken.
    if (wordsQueued(leadId)) continue;
    markActed(leadId, turn.n, turn.at);
    if (leadId === top) {
      void passOn(leadId, turn).catch((e) => flash(`The top lead's PASS didn't go: ${errText(e)}`));
      continue;
    }
    const mine = projectLead(leadId);
    if (mine) void act(leadId, mine.projectId, turn).catch((e) => flash(`The lead's actions didn't go: ${errText(e)}`));
  }
}

/** The top lead's PASS lines, forwarded to each project's lead; its other
 *  action lines are refused. */
async function passOn(topId: string, { texts, overtaken }: ToAct) {
  const s = getState();
  const targets: PassTarget[] = Object.entries(allCards()).flatMap(([projectId, card]) => {
    const p = s.projects[projectId];
    if (!card.lead || !p) return [];
    return [{ project: p.name, agentId: card.lead.agentId, running: leadState(card.lead, s.agents) === "running", level: levelOf(card.lead) }];
  });
  const reports = await runPasses(texts.flatMap(parseActions), targets, async (agentId, line) => {
    await tell(agentId, [line]);
    void logHandoff({ from: topId, to: agentId, text: line });
  });
  await tell(topId, [...refuseOvertaken(overtaken), ...reports].map(reportLine));
}

/** Yes or No on a lead's ASK row in the dialogue. */
export function answerLeadAsk(leadId: string, n: number, ask: AskAction, yes: boolean, at?: number) {
  const mine = projectLead(leadId);
  return answerAsk(askKey(leadId, n, ask, at), ask, yes, {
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
  });
}

/** The lead's level, from Settings or its card: saved (which updates its
 *  guard, through scopes.json), and a running lead told what it may do now, from its next reply on. */
export function setLeadLevel(projectId: string, lead: CardLead, level: LeadLevel) {
  const { acts: _was, ...rest } = lead;
  const next = { ...rest, level };
  saveLead(projectId, next);
  if (leadState(lead, getState().agents) !== "running") return;
  const id = lead.agentId;
  // What it said before now isn't acted on, in a turn under way too.
  updateLeadActs((x) => ({ levelAt: { ...x.levelAt, [id]: Math.floor(Date.now() / 1000) } }));
  void tell(id, [levelLine(level, lead.maxTasks ?? DEFAULT_MAX_TASKS)]);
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
    let before: Snapshot | null = null;
    let seen: { agents: State["agents"]; prs: State["prs"]; stuck: StuckEntries; reviews: ReviewRecords; verdicts: number } | null = null;
    // Bumped when a verdict is read, which the store doesn't signal.
    let verdicts = 0;
    let leadsBefore: RosterEntry[] | null = null;
    const tick = () => {
      const s = getState();
      if (!s.loaded || s.link.state !== "connected") return stallsPaused();
      // The top lead hears when a project's lead starts or stops.
      const leadsNow = currentRoster(s);
      const top = s.prefs.topLead;
      const topAgent = top ? s.agents[top.agentId] : undefined;
      const was = leadsBefore;
      if (topAgent && !topAgent.archived && was && rosterLine(was) !== rosterLine(leadsNow))
        void inTurn(topAgent.id, () => tellRoster(was, leadsNow, leadQueue(topAgent.id, topAgent)));
      leadsBefore = leadsNow;
      // S28: what each finished lead turn says to do, and how the tasks
      // leads started are getting on.
      tellCutShort();
      actOnTurns();
      followStarts();
      followReports(tell);
      for (const [leadId, stalls] of stallEvents(s, runningLeads(allCards(), s.agents, s.projects)))
        void inTurn(leadId, () =>
          send(leadId, stalls).then(
            (went) => stallsTold(getState(), stalls, went ? "went" : "stopped"),
            (e) => {
              stallsTold(getState(), stalls, "failed");
              throw e;
            },
          ),
        );
      for (const e of heldFinishes()) void inTurn(e.leadId, () => send(e.leadId, [e]));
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
      const byLead = new Map<string, LeadEvent[]>();
      for (const e of events) byLead.set(e.leadId, [...(byLead.get(e.leadId) ?? []), e]);
      for (const [leadId, list] of byLead) void inTurn(leadId, () => send(leadId, list));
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
