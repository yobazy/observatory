// A lead starts tasks and looks after them (S28): a project's lead writes
// action lines in its reply (START, NUDGE, ASK merge, ASK archive, and with
// its level ARCHIVE, REMOVE, MERGE and RELEASE, and REPORT at any level:
// leadReport.ts) and the app carries them
// out, so the caps, budget holds and the lead's level (leadLevel.ts) all
// live here, not in the lead's prompt. The lead never spawns threads or
// sends to them itself. This file is the pure part: reading the lines out of
// a reply, deciding each one, the [observatory] line that reports it back,
// which lead turn to act on, and what's kept of it all. leadRunner.ts wires
// it to the app. Kept free of the app so its tests run under plain Node.
// Value imports name their .ts files: the tests load this module in Node.
import { useSyncExternalStore } from "react";
import { LINE_PREFIX, MAX_LINE } from "./lead.ts";
import { overLevel, type LeadLevel, type LeadPower } from "./leadLevel.ts";
import { placedAsk, planName, planRefusal, type PlanAsk } from "./leadPlans.ts";
import { reportRefusal, reportedLine, type ReportTo } from "./leadReport.ts";
import { findWorktree, type WorktreeFacts } from "./leadWorktrees.ts";
import { onOtherWindow } from "./ownStorage.ts";
export { archiveRefusal } from "./leadReport.ts";
export { ARRIVAL_MS, NUDGE_WINDOW_MS, nudgesWithin, startedState, type StartedState } from "./leadTaskState.ts";
export { decidePass, passLine, runPasses, type PassTarget } from "./leadPass.ts";
export { replyToAct } from "./leadTurns.ts";
export { askLines, parseActions, validBranch, withoutActions } from "./leadLines.ts";
import type { DoneReport, Stop } from "./workerReport.ts";
import type { Workspace } from "./workspaces.ts";

export type LeadAction =
  | { kind: "start"; branch: string; brief: string }
  | { kind: "nudge"; agentId: string; message: string }
  /** The answer to a task's ASK LEAD question (workerReport.ts). */
  | { kind: "reply"; agentId: string; answer: string }
  | { kind: "ask"; what: "merge"; pr: number; why: string }
  | { kind: "ask"; what: "archive"; agentId: string; why: string }
  | PlanAsk
  /** Act on safe things (3): a thread that said ✅ Safe to close, archived. */
  | { kind: "archive"; agentId: string; why: string }
  /** Act on safe things (3): a clean worktree whose PR merged, removed, by its name or its folder's path. */
  | { kind: "remove"; branch: string; why: string }
  /** Merge and release (4): a green PR, merged. */
  | { kind: "merge"; pr: number; why: string }
  /** Merge and release (4): a task that cuts a release. */
  | { kind: "release"; branch: string; brief: string }
  /** The top lead's one action: work for a project's lead. */
  | { kind: "pass"; project: string; brief: string }
  /** Any level: a bug in Observatory, sent to Observatory's own lead. */
  | { kind: "report"; text: string }
  /** Meant as one of these, but it can't be read (leadLines.ts): refused, with why. */
  | { kind: "unread"; line: string; why: string };

export type AskAction = Extract<LeadAction, { kind: "ask" }>;
/** What a reply can leave for you to answer. */
export type LeadAsk = AskAction | PlanAsk;

/** A lead may start this many of its tasks at once, unless its card says. */
export const DEFAULT_MAX_TASKS = 2;
/** Nudges to one thread within NUDGE_WINDOW_MS (leadTaskState.ts). */
export const MAX_NUDGES = 3;

// ---- deciding ----

export interface DecideContext {
  /** The lead's level (leadLevel.ts): what it may do at all. */
  level: LeadLevel;
  /** The top lead: it acts only through project leads. */
  top: boolean;
  leadId: string;
  projectId: string;
  /** The lead's started tasks still queued or running. */
  running: number;
  maxTasks: number;
  /** Why launches are held now (a budget), or null. */
  hold: string | null;
  /** Branches already a worktree in the project, or a START still waiting. */
  branches: ReadonlySet<string>;
  /** Every thread Observatory knows, with its project, and whether it's at
   *  rest saying ✅ Safe to close; when it isn't, what its reply was found
   *  to say instead (archiveRefusal()). */
  threads: Record<string, { projectId: string | null; archived?: boolean; safe?: boolean; unsafe?: string }>;
  /** Nudges sent to a thread within the last hour. */
  nudges: (agentId: string) => number;
  /** Whether a task of this lead's has an ASK LEAD question open to it, not
   *  yet answered (workerReport.ts): a REPLY needs one, and answers it. */
  asked: (agentId: string) => boolean;
  /** The project's worktrees, by name (leadWorktrees.ts). */
  worktrees: Record<string, WorktreeFacts>;
  /** Observatory's own lead, which a REPORT goes to (leadReport.ts). */
  reportTo?: ReportTo;
  /** The project's workspaces, or null where they aren't known. */
  workspaces?: Workspace[] | null;
}

export type Decision = { ok: true } | { ok: false; reason: string };

const no = (reason: string): Decision => ({ ok: false, reason });

/** What an action line asks the app to do, as leadLevel.ts counts it. */
export function powerOf(a: Exclude<LeadAction, { kind: "pass" | "report" | "unread" }>): LeadPower {
  return a.kind;
}

/** Whether the app carries out an action line, or why not. Everything a
 *  lead does is in its own project: a thread or worktree elsewhere is
 *  refused, and a START always starts in the lead's project. A PR is
 *  checked against GitHub as it's merged or asked about (leadMerge.ts). */
export function decide(a: LeadAction, c: DecideContext): Decision {
  if (a.kind === "unread") return no(a.why);
  if (c.top) return no("the top lead acts only through project leads");
  if (a.kind === "pass") return no("only the top lead passes work on");
  const unreported = a.kind === "report" && reportRefusal(c.leadId, c.reportTo);
  if (a.kind === "report") return unreported ? no(unreported) : { ok: true };
  const over = overLevel(powerOf(a), c.level);
  if (over) return no(over);
  const unplanned = a.kind === "plan" && planRefusal(a, c.workspaces ?? null);
  if (unplanned) return no(unplanned);
  if (a.kind === "start" || a.kind === "release") {
    if (c.hold) return no(c.hold);
    if (c.running >= c.maxTasks) return no(`${c.running} of your tasks are running, at most ${c.maxTasks}`);
    if (c.branches.has(a.branch)) return no(`${a.branch} is already a worktree in this project`);
    return { ok: true };
  }
  if (a.kind === "remove") {
    const found = findWorktree(a.branch, c.worktrees);
    if (typeof found === "string") return no(found);
    const { name, facts: w } = found;
    if (w.main) return no("that's the project's main checkout");
    if (w.clean === undefined) return no(`couldn't tell whether ${name} has uncommitted changes`);
    if (!w.clean) return no(`${name} has uncommitted changes`);
    if (w.busy) return no(`a thread is still working in ${name}`);
    return { ok: true };
  }
  const id =
    a.kind === "nudge" || a.kind === "reply" || a.kind === "archive" || (a.kind === "ask" && a.what === "archive")
      ? (a as { agentId: string }).agentId
      : null;
  if (id !== null) {
    const t = c.threads[id];
    if (id === c.leadId) return no("that's your own thread");
    if (!t) return no("no thread has that id");
    if (t.projectId !== c.projectId) return no("that thread is in another project");
    if (t.archived) return no("that thread is archived");
    if (a.kind === "nudge" && c.nudges(id) >= MAX_NUDGES) return no(`it was nudged ${MAX_NUDGES} times in the last hour`);
    // One answer per question: otherwise REPLY would be a NUDGE without its cap.
    if (a.kind === "reply" && !c.asked(id)) return no("it hasn't asked you anything; use NUDGE");
    if (a.kind === "archive" && !t.safe) return no(t.unsafe ?? "it hasn't said ✅ Safe to close");
    return { ok: true };
  }
  return { ok: true };
}

// ---- reporting back ----

export type Report =
  | { kind: "started"; branch: string; agentId: string }
  | { kind: "queued"; branch: string; why: string }
  | { kind: "refused"; action: LeadAction; reason: string }
  /** Left for an app on the Mac to carry out. */
  | { kind: "left"; action: LeadAction; why: string }
  | { kind: "nudged"; agentId: string }
  /** Not sent: the thread is stopped at a usage limit. It goes once it can. */
  | { kind: "held"; what: "nudge" | "answer"; agentId: string; why: string }
  | { kind: "replied"; agentId: string }
  | { kind: "archived"; agentId: string }
  | { kind: "removed"; branch: string }
  | { kind: "merged"; pr: number; held?: boolean }
  | { kind: "passed"; project: string }
  | { kind: "reported"; to: string }
  | { kind: "answered"; ask: AskAction; yes: boolean; error?: string };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** An action as its line names it: `START fix-clipping`, `NUDGE a1`, `ASK merge #12`. */
export function actionName(a: LeadAction): string {
  if (a.kind === "start") return `START ${a.branch}`;
  if (a.kind === "nudge") return `NUDGE ${a.agentId}`;
  if (a.kind === "reply") return `REPLY ${a.agentId}`;
  if (a.kind === "pass") return `PASS ${a.project}`;
  if (a.kind === "archive") return `ARCHIVE ${a.agentId}`;
  if (a.kind === "remove") return `REMOVE ${a.branch}`;
  if (a.kind === "merge") return `MERGE #${a.pr}`;
  if (a.kind === "release") return `RELEASE ${a.branch}`;
  if (a.kind === "report") return "REPORT";
  if (a.kind === "plan") return planName(a);
  if (a.kind === "unread") return a.line.length > 80 ? `${a.line.slice(0, 79)}…` : a.line;
  return a.what === "merge" ? `ASK merge #${a.pr}` : `ASK archive ${a.agentId}`;
}

/** The [observatory] line a decision goes back to the lead as. */
export function reportLine(r: Report): string {
  const body = (() => {
    switch (r.kind) {
      case "started":
        return `started ${r.branch} (agent ${r.agentId})`;
      case "queued":
        return `queued ${r.branch}, waiting: ${r.why}`;
      case "left":
        return `${actionName(r.action)} waits: ${r.why}`;
      case "refused":
        return `refused ${actionName(r.action)}: ${oneLine(r.reason)}`;
      case "nudged":
        return `nudged ${r.agentId}`;
      case "held":
        return `held your ${r.what} to ${r.agentId}, not sent: ${oneLine(r.why)}. Don't send it again: Observatory sends it once the thread can take it`;
      case "replied":
        return `sent your answer to ${r.agentId}`;
      case "archived":
        return `archived ${r.agentId}`;
      case "removed":
        return `removed the worktree on ${r.branch}`;
      case "merged":
        return `merged #${r.pr}${r.held ? ", which was labelled hold" : ""}`;
      case "passed":
        return `passed to Lead ${r.project}`;
      case "reported":
        return `reported the bug to ${r.to}`;
      case "answered": {
        const a = r.ask;
        const what = a.what === "merge" ? `#${a.pr}` : a.agentId;
        if (r.error) return `couldn't ${a.what === "merge" ? "merge" : "archive"} ${what}: ${oneLine(r.error)}`;
        // "The user", not "you": the lead reads "you" as itself.
        if (a.what === "merge") return r.yes ? `the user merged ${what} (your ASK)` : `the user said no to merging ${what}`;
        return r.yes ? `the user archived ${what} (your ASK)` : `the user said no to archiving ${what}`;
      }
    }
  })();
  const line = `${LINE_PREFIX}${body}`;
  return line.length <= MAX_LINE ? line : `${line.slice(0, MAX_LINE - 1)}…`;
}

// ---- carrying them out ----

/** What carrying out a reply's actions needs from the app. */
export interface RunDeps {
  /** The context to decide the next action in, looked at afresh for each
   *  (an earlier START in the same reply counts against the cap). */
  context: () => DecideContext;
  /** Why none of the rest may be carried out any more (the lead was stopped,
   *  or told something), asked before each, or null. */
  still: () => Promise<string | null>;
  /** Queue a new task (queueNewTask()) and record it as the lead's; what it
   *  waits for (launchOrder.ts), or null when it starts now. */
  start: (branch: string, brief: string) => Promise<{ why: string | null }> | { why: string | null };
  /** Why an action waits for the Mac app instead, having been left for it, or null (leadLater.ts). */
  leave?: (a: LeadAction) => Promise<string | null>;
  /** Send a follow-up through enqueue() (queue.ts) and count it; why it's
   *  held at a usage limit instead, or null. */
  nudge: (agentId: string, message: string) => Promise<unknown>;
  /** Send a task the answer to its question, through enqueue(), as above. */
  reply?: (agentId: string, answer: string) => Promise<unknown>;
  /** A thread's title, for the dialogue's line. */
  name: (agentId: string) => string;
  /** Archive a thread (it said ✅ Safe to close). */
  archive: (agentId: string) => Promise<unknown> | void;
  /** Ask GitHub whether a worktree's work is in main or a merged PR, when
   *  the app's record doesn't say (gh/landed.rs): the commit it's at, or
   *  throws with why not. */
  landed: (where: string) => Promise<string>;
  /** Remove a worktree, by its folder's path (its name when that isn't
   *  known), still at `head` (unset: the commit the app has it at). */
  remove: (where: string, head?: string) => Promise<unknown>;
  /** Merge a PR, by number, if GitHub has it ready now (leadMerge.ts). */
  merge: (pr: number) => Promise<{ held: boolean } | void>;
  /** Why the user can't be asked to merge a PR, from GitHub, or null. */
  askable: (pr: number) => Promise<string | null>;
  /** File a bug with Observatory's lead (decide() found it running); its name. */
  report?: (text: string) => Promise<string>;
}

export interface RunResult {
  reports: Report[];
  /** The dialogue's lines under the reply: "Started fix-clipping". */
  lines: string[];
  /** The asks to show with Yes and No. */
  asks: LeadAsk[];
}

/** Decide each action in order and carry out the ones that may run. One
 *  that throws is refused with what went wrong, and the rest still run. */
export async function runActions(actions: LeadAction[], deps: RunDeps): Promise<RunResult> {
  const out: RunResult = { reports: [], lines: [], asks: [] };
  for (const a of actions) {
    const refuse = (reason: string) => out.reports.push({ kind: "refused", action: a, reason });
    try {
      const stopped = await deps.still();
      if (stopped) {
        refuse(stopped);
        continue;
      }
      const c = deps.context();
      const d = decide(a, c);
      if (!d.ok) {
        refuse(d.reason);
        continue;
      }
      const why = await deps.leave?.(a);
      if (why) {
        const what = actionName(a);
        out.reports.push({ kind: "left", action: a, why });
        out.lines.push(`Left ${what} for the Mac`);
      } else await carryOut(a, c, deps, out);
    } catch (e) {
      refuse(e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}

/** Carry out one action decide() let through; what came of it goes in `out`. */
async function carryOut(a: LeadAction, c: DecideContext, deps: RunDeps, out: RunResult) {
  const done = (report: Report | null, line: string) => {
    if (report) out.reports.push(report);
    out.lines.push(line);
  };
  switch (a.kind) {
    case "start":
    case "release": {
      const { why } = await deps.start(a.branch, a.brief);
      return why === null ? done(null, `Started ${a.branch}`) : done({ kind: "queued", branch: a.branch, why }, `Queued ${a.branch}`);
    }
    case "archive": {
      // Named before it goes: an archived thread may leave the store.
      const name = deps.name(a.agentId);
      await deps.archive(a.agentId);
      return done({ kind: "archived", agentId: a.agentId }, `Archived ${name}`);
    }
    case "remove": {
      const found = findWorktree(a.branch, c.worktrees);
      if (typeof found === "string") throw new Error(found);
      const where = found.facts.path ?? found.name;
      const head = found.facts.merged ? undefined : await deps.landed(where);
      // A thread may have gone to work there while GitHub was asked.
      const still = decide(a, deps.context());
      if (!still.ok) throw new Error(still.reason);
      await deps.remove(where, head);
      return done({ kind: "removed", branch: found.name }, `Removed ${found.name}`);
    }
    case "merge": {
      const held = !!(await deps.merge(a.pr))?.held;
      return done({ kind: "merged", pr: a.pr, ...(held ? { held } : {}) }, `Merged #${a.pr}${held ? ", which was labelled hold" : ""}`);
    }
    case "nudge": {
      const held = await deps.nudge(a.agentId, a.message);
      if (typeof held === "string") return done({ kind: "held", what: "nudge", agentId: a.agentId, why: held }, `Held a nudge to ${deps.name(a.agentId)}: ${held}`);
      return done({ kind: "nudged", agentId: a.agentId }, `Nudged ${deps.name(a.agentId)}`);
    }
    case "reply": {
      if (!deps.reply) throw new Error("replies aren't wired here");
      const held = await deps.reply(a.agentId, a.answer);
      if (typeof held === "string") return done({ kind: "held", what: "answer", agentId: a.agentId, why: held }, `Held an answer to ${deps.name(a.agentId)}: ${held}`);
      return done({ kind: "replied", agentId: a.agentId }, `Answered ${deps.name(a.agentId)}`);
    }
    case "report": {
      if (!deps.report) throw new Error("reports aren't wired here");
      const to = await deps.report(a.text);
      return done({ kind: "reported", to }, reportedLine(to, a.text));
    }
    case "ask": {
      const why = a.what === "merge" ? await deps.askable(a.pr) : null;
      if (why) throw new Error(why);
      return void out.asks.push(a);
    }
    case "plan":
      out.asks.push(placedAsk(a, c.workspaces ?? null));
  }
}

// ---- answering an ASK ----

/** What Yes and No on an ASK row need. */
export interface AnswerDeps {
  merge: (pr: number) => Promise<unknown>;
  archive: (agentId: string) => Promise<unknown> | void;
  /** The line goes to the lead (deliver(), batched with its other lines). */
  tell: (line: string) => Promise<unknown> | void;
}

/** Yes or No on an ASK row: Yes merges or archives, No does nothing, and
 *  the lead hears which. Each ask is answered once (by `key`); a second
 *  press does nothing and resolves null. */
export async function answerAsk(key: string, ask: AskAction, yes: boolean, deps: AnswerDeps): Promise<string | null> {
  if (isAnswered(key)) return null;
  markAnswered(key);
  let error: string | undefined;
  if (yes) {
    try {
      if (ask.what === "merge") await deps.merge(ask.pr);
      else await deps.archive(ask.agentId);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const line = reportLine({ kind: "answered", ask, yes, ...(error ? { error } : {}) });
  await deps.tell(line);
  if (error) throw new Error(error);
  return line;
}

/** An ask's key: the lead, the reply and the line, so a later reply asking
 *  the same thing is a new ask. The reply is its entry and its time (`at`,
 *  S29): a restarted session numbers its entries from 0 again, so an entry
 *  alone could name an old reply. Keys from before S29 have no time. */
export const askKey = (leadId: string, n: number, a: LeadAsk, at?: number) =>
  `${leadId}|${at === undefined ? n : `${n}@${at}`}|${actionName(a)}`;

// ---- lead-started tasks ----

/** A task a lead started, kept so its cap and the card can count it. */
export interface LeadTask {
  leadId: string;
  projectId: string;
  batchId: string;
  taskId: string;
  branch: string;
  at: number;
  /** The lead's reply whose START it was (S29: the chat shows its card
   *  under that reply). Missing on tasks started before S29. */
  n?: number;
  /** That reply's time (Unix seconds): with `n`, it names the reply even
   *  after a restart numbers entries from 0 again. */
  replyAt?: number;
  agentId?: string;
  /** Its START has been reported back (started, or refused once its launch failed). */
  told?: boolean;
  /** Its START asked for a DONE report (workerReport.ts): only then is one read, or missed. */
  reports?: boolean;
  /** Its DONE report, with when it was read (ms). */
  report?: DoneReport & { at: number };
  /** Escalated to the lead for stopping without one. */
  escalated?: Stop;
  /** When its thread was first seen gone, and its CLI seen to exit (ms), for the escalation's grace. */
  goneAt?: number;
  /** Its thread was archived, or at rest with its PR merged, when last seen: gone after that, it isn't lost. */
  closed?: boolean;
  exitedAt?: number;
  /** `${status_changed_at}` of the turn whose last reply was read. */
  readAt?: number;
  /** Its open ASK LEAD question, until the lead answers. */
  asked?: { question: string; at: number };
  /** When this last changed (ms), for two copies' word on it (leadShared.ts). */
  mod?: number;
  /** The copy of the app whose Dispatch has it, and how often it changed hands. */
  host?: string;
  moves?: number;
  /** That copy has begun starting its thread: no other may. */
  launching?: boolean;
  /** Why it never started. */
  failed?: string;
  /** What it's to do, until it has started: another copy can take it over. */
  brief?: string;
  /** Only an app starts it (a RELEASE). */
  mac?: boolean;
}

// ---- what's kept ----

export interface Nudge {
  leadId: string;
  agentId: string;
  at: number;
}

/** What a reply made happen, shown under it in the dialogue: lines like
 *  "Started fix-clipping", and the asks still to answer. */
export interface Outcome {
  n: number;
  /** The reply's time (Unix seconds), so a restarted session's reply with
   *  the same entry number isn't taken for it. Missing before S29. */
  at?: number;
  lines: string[];
  asks: LeadAsk[];
}

export interface LeadActs {
  /** The last reply this copy of the app acted on, by lead, and when it was
   *  said (Unix seconds). What goes is the lead's record (leadRecord.ts), as
   *  another copy may have acted since; this starts one off. */
  acted: Record<string, number>;
  actedAt: Record<string, number>;
  /** When each lead's level last changed (Unix seconds): what it wrote before goes by neither. */
  levelAt: Record<string, number>;
  /** The level last picked for each, by any copy, and when (ms). */
  levels: Record<string, { level: LeadLevel; at: number }>;
  nudges: Nudge[];
  /** Asks answered, by askKey(). */
  answered: string[];
  outcomes: Record<string, Outcome>;
  /** Every reply's outcome, oldest first (S29: the chat shows each under
   *  its reply, not only the latest). */
  history: (Outcome & { leadId: string })[];
  tasks: LeadTask[];
}

const KEY = "observatory.leadActions";
const EMPTY: LeadActs = { acted: {}, actedAt: {}, levelAt: {}, levels: {}, nudges: [], answered: [], outcomes: {}, history: [], tasks: [] };
/** Asks kept, and tasks and nudges: enough for every lead's, since what's
 *  dropped here isn't counted against its limits. */
const KEEP = 200;
const KEEP_COUNTED = 1_000;

const arr = <T>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);

function load(): LeadActs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return { ...EMPTY };
    return {
      acted: raw.acted && typeof raw.acted === "object" ? raw.acted : {},
      actedAt: raw.actedAt && typeof raw.actedAt === "object" ? raw.actedAt : {},
      levelAt: raw.levelAt && typeof raw.levelAt === "object" ? raw.levelAt : {},
      levels: raw.levels && typeof raw.levels === "object" ? raw.levels : {},
      nudges: arr<Nudge>(raw.nudges).filter((n) => n && typeof n.agentId === "string" && typeof n.at === "number"),
      answered: arr<string>(raw.answered).filter((s) => typeof s === "string"),
      outcomes: raw.outcomes && typeof raw.outcomes === "object" ? raw.outcomes : {},
      history: arr<Outcome & { leadId: string }>(raw.history).filter((o) => o && typeof o.leadId === "string" && typeof o.n === "number"),
      tasks: arr<LeadTask>(raw.tasks).filter((t) => t && typeof t.taskId === "string" && typeof t.leadId === "string"),
    };
  } catch {
    return { ...EMPTY };
  }
}

let state: LeadActs | null = null;
const listeners = new Set<() => void>();

export function leadActs(): LeadActs {
  return (state ??= load());
}

/** Drop what's in memory and read it from storage again (tests). */
export function reloadLeadActs() {
  state = load();
  listeners.forEach((l) => l());
}

// An ask answered in another window is answered here too.
onOtherWindow(KEY, reloadLeadActs);

/** `asIs`: another copy's word, with the times it gave. */
export function updateLeadActs(f: (s: LeadActs) => Partial<LeadActs>, opts: { asIs?: boolean } = {}) {
  const now = leadActs();
  const next = { ...now, ...f(now) };
  if (next.tasks !== now.tasks && !opts.asIs) {
    const was = new Map(now.tasks.map((t) => [t.taskId, t]));
    // Later than what it was made from, whatever this machine's clock says.
    next.tasks = next.tasks.map((t) => (was.get(t.taskId) === t ? t : { ...t, mod: Math.max(Date.now(), (was.get(t.taskId)?.mod ?? 0) + 1) }));
  }
  next.nudges = next.nudges.slice(-KEEP_COUNTED);
  next.answered = next.answered.slice(-KEEP);
  next.tasks = next.tasks.slice(-KEEP_COUNTED);
  next.history = next.history.slice(-KEEP);
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Without storage it lasts until the app quits.
  }
  listeners.forEach((l) => l());
}

export function useLeadActs(): LeadActs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    leadActs,
  );
}

export const isAnswered = (key: string) => leadActs().answered.includes(key);
export const markAnswered = (key: string) => updateLeadActs((s) => ({ answered: [...s.answered, key] }));

/** A reply acted on by this copy. */
export const markActed = (leadId: string, n: number, at?: number) =>
  updateLeadActs((s) => ({ acted: { ...s.acted, [leadId]: n }, ...(at ? { actedAt: { ...s.actedAt, [leadId]: at } } : {}) }));

/** What another copy of the app has of a lead's asks, and which are answered. */
export function adoptAsks(leadId: string, asks: readonly Outcome[], answered: readonly string[]) {
  const { history, answered: known } = leadActs();
  const had = new Set(history.filter((o) => o.leadId === leadId).map((o) => `${o.n}@${o.at}`));
  const more = asks.filter((o) => !had.has(`${o.n}@${o.at}`)).map((o) => ({ ...o, leadId }));
  const settled = answered.filter((k) => !known.includes(k));
  if (more.length || settled.length) updateLeadActs((s) => ({ history: [...s.history, ...more], answered: [...s.answered, ...settled] }));
}

/** What each of a lead's replies made happen, in the order they came: the
 *  history, and its latest outcome (kept before S29 without a history). */
export function outcomesOf(leadId: string, s: LeadActs = leadActs()): Outcome[] {
  const out: Outcome[] = s.history.filter((o) => o.leadId === leadId).map(({ leadId: _l, ...o }) => o);
  const last = s.outcomes[leadId];
  if (last && !out.some((o) => o.n === last.n && o.at === last.at)) out.push(last);
  return out;
}

/** The lead's tasks, newest first. Counted by project, so a restarted lead
 *  keeps its cap and its list. */
export function tasksOf(projectId: string, s: LeadActs = leadActs()): LeadTask[] {
  return s.tasks.filter((t) => t.projectId === projectId).sort((a, b) => b.at - a.at);
}
