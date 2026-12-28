import { useRef, useSyncExternalStore } from "react";
import type { ShellRun } from "./command";
import type { GitState } from "./git";
import type { UsageReport } from "./usage";
import type { AutomationsReport, Watches } from "./automations";
import type { DesktopPrefs } from "./theme";
import { byPriority, rank } from "./priority.ts";
import { threadOrder } from "./threadOrder.ts";
import { allCards } from "./cards.ts";
import { leadIds, withoutLeads } from "./lead.ts";
import { withFoundLeads } from "./leadChat.ts";
import { isAssistant, withAssistant } from "./assistant.ts";
import { isChats } from "./chats.ts";
import { DEFAULTS_PAGE, FOLDER_PAGE_ROWS, PROJECT_DEFAULT_ROWS } from "./settingsRows.ts";
import type { PrState } from "./prs";
import type { Queued } from "./queue";
import type { FanOut } from "./fanout";
import type { PreviewFile, PreviewState } from "./preview";
import type { ShelfItem } from "./shelf";
import type { MockComment } from "./comments";
import type { AgentUrl, PortReach } from "./serving";
import type { Live, StatusOverride } from "./programStatus";
import { HERE, onMachine, twins, type HubLink, type RepoOf } from "./remote.ts";
import { clearNotice, flash, holdNotice } from "./notices.ts";
import { needsYou } from "./inboxFeed.ts";
import { OPENS_TO } from "./ownThread.ts";
import type { Agent, AgentStatus, LinkState, Project, SessionRef, TerminalTab, Worktree } from "./types";

export interface State {
  link: LinkState;
  /** True once the first Snapshot has landed. */
  loaded: boolean;
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
  terminals: Record<string, TerminalTab>;
  selectedProject: string | null;
  selectedSession: SessionRef | null;
  /** Bumped on every (re)connect so attached panes re-attach. */
  epoch: number;
  /** Bumped on every Snapshot: each connect's full entity list has landed. */
  snapshots: number;
  /** Git state per worktree id, from `useGitPolling`. */
  git: Record<string, GitState>;
  /** What Stages shows: its branches (unset too), the task board, or only your steps. */
  stagePage?: "branches" | "tasks" | "mine";
  /** Which main view fills the space right of the sidebar. */
  view: "home" | "sessions" | "usage" | "activity" | "automations" | "pipelines" | "ideas" | "settings" | "review" | "compare" | "dispatch" | "uncommitted" | "inbox" | "metrics" | "matrix" | "stages" | "threads";
  /** The checkout the review view shows (Review.tsx). */
  review: string | null;
  /** The thread a review was opened from, whose turn tops it. */
  reviewFrom: string | null;
  /** Tasks fanned out over several worktrees, by group id (fanout.ts), and
   *  the group the compare view shows. */
  fanouts: Record<string, FanOut>;
  compare: string | null;
  /** The pull request on each worktree's branch, by worktree id (prs.ts). */
  prs: Record<string, PrState>;
  copies: Record<string, import("./copyName.ts").CopyFacts>; // by copyKey (copies.ts)
  /** Prompts waiting for an agent's turn to end, by agent id (queue.ts). */
  queue: Record<string, Queued[]>;
  /** Commands each agent was given as "! cmd" and hasn't finished. */
  shellRuns: Record<string, ShellRun[]>;
  /** The last usage scan (`usage.ts`), and why the latest one failed. */
  usage: UsageReport | null;
  usageError: string | null;
  /** The other machines' reports, by name (usage.ts refreshElsewhere); `told`: by an app, to this server. */
  usageElsewhere: Record<string, { report: UsageReport | null; at: number; error: string | null; told?: true }>;
  /** The last read of background jobs (`automationsLoad.ts`), and why the
   *  latest one failed. */
  automations: AutomationsReport | null;
  automationsError: string | null;
  /** Each job's `runs` count as the app has watched it (automations.ts). */
  automationWatch: Watches;
  /** The agent "Fix with an agent" last started on each job, by label. */
  automationFixes: Record<string, string>;
  /** nebula's shared `theme` setting (the accent), and the desktop app's own prefs. */
  theme: string;
  prefs: DesktopPrefs;
  /** The surfaces in use, with "system" resolved: what the terminal matches. */
  mode: "dark" | "black" | "light";
  /** Wall clock, whole minutes: bumped each minute so time-bound views
   *  (the 5-hour window) expire on their own. */
  minute: number;
  /** Where each run terminal is serving, read off its output (runs.ts). */
  runUrls: Record<string, string>;
  /** Where each agent's own dev servers are, newest first, and whether each
   *  still answers, read off the agent's output (serving.ts). */
  agentUrls: Record<string, AgentUrl[]>;
  /** Another machine's ports its threads and run terminals serve on, as it
   *  answered: up, and reachable from here or not (serving.ts). */
  machinePorts: Record<string, Record<number, PortReach>>;
  /** Agents stopped at a usage limit the daemon still counts as running, by
   *  agent id: the line that said so, and the daemon's status_changed_at it
   *  was read against (limits.ts). Shown as waiting on you meanwhile. */
  limits: Record<string, { message: string; since: number; seenAt?: number }>;
  /** Claude agents back at their prompt after a turn that never told the
   *  daemon it ended, by agent id: the daemon's status_changed_at it was read
   *  against, and when it was seen (stallWatch.ts). Shown as finished meanwhile. */
  stalls: Record<string, { since: number; seenAt?: number }>;
  /** Claude threads with a question on their screen though nebula has them
   *  working or finished (askHold.ts), and which. Shown as waiting on you
   *  meanwhile. */
  asks: Record<string, "running" | "finished">;
  /** What each agent's CLI last said about itself, by agent id: its terminal's
   *  OSC 7501 report and Observatory's own hook events (programStatus.ts). */
  live: Record<string, { osc?: Live; hook?: Live }>;
  /** A status shown over the daemon's, by agent id, while the daemon's stays
   *  `from` at `since` (programStatusWatch.ts): a report that took over, or
   *  a turn you interrupted. */
  overrides: Record<string, StatusOverride>;
  /** Working threads with nothing new for 30 minutes, by agent id: when they
   *  were marked (programStatusWatch.ts). A label only ("Quiet 30m+"): they
   *  stay running for the queue, leads and everything else. */
  quiet: Record<string, number>;
  /** Each project's own logo, by repo path; null when it keeps none (icons.ts). */
  logos: Record<string, string | null>;
  /** A one-line flash at the bottom of the window, e.g. "x is already a project". */
  notice: string | null;
  /** A button on the notice: "Undo". */
  noticeAction: { label: string; run: () => void } | null;
  /** Projects whose folder is no longer on disk, by id (relocate.ts). */
  missingProjects: Record<string, true>;
  /** Documents opened in the background from Reader. */
  readerFiles: PreviewFile[];
  /** The files open in the preview, over or beside the terminal (preview.ts). */
  preview: PreviewState | null;
  /** Files each task has shown, pinned first, by agent id (shelf.ts). */
  shelf: Record<string, ShelfItem[]>;
  /** When each file was last opened in the preview, ms by path (shelf.ts). */
  fileOpened: Record<string, number>;
  /** Comments on previewed files, by path (comments.ts). */
  comments: Record<string, MockComment[]>;
  /** A tag looked for across projects: the sidebar's "#tag" filter, or one
   *  picked in ⌘K. A project opened meanwhile turns its chip on. */
  tagFilter: string | null;
  /** The session last opened from the triage queue (triage.ts), with its
   *  label then, for the usage log's `queue.open`. */
  queueOpened: { agent: string; label: string; at: number } | null;
  /** The Settings tab open last, where Settings opens next (remembered). */
  settingsTab: string;
  /** A row for Settings to scroll to and tint, once: `n` tells two asks for
   *  the same row apart (openSettings). */
  settingsRow: { id: string; n: number } | null;
  /** The page Settings › Projects shows: a card key, DEFAULTS_PAGE, or null
   *  for the project you're in (settingsRows.ts). */
  settingsProject: string | null;
  /** The machine each project, checkout, thread and shell is on, by id, when
   *  it isn't this Mac (remote.ts, S44). */
  machineOf: Record<string, string>;
  /** Each project's GitHub repo, so copies in differently named folders
   *  still list as one (remote.ts `RepoOf`, repoIds.ts). */
  repoOf: RepoOf;
  /** Each other machine's connection, by name (hubs.ts). */
  hubs: Record<string, HubLink>;
  /** The list's machine filter: "here" (this Mac), a machine's name, or
   *  null for every machine (remembered). */
  machineFilter: string | null;
}

function loadFanOuts(): Record<string, FanOut> {
  try {
    const raw = JSON.parse(localStorage.getItem("observatory.fanouts") ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

const SELECTION_KEY = "observatory.selection";
const SETTINGS_TAB_KEY = "observatory.settingsTab";
const MACHINE_FILTER_KEY = "observatory.sidebar.machine";

function loadMachineFilter(): string | null {
  try {
    return localStorage.getItem(MACHINE_FILTER_KEY) || null;
  } catch {
    return null;
  }
}

function loadSettingsTab(): string {
  try {
    return localStorage.getItem(SETTINGS_TAB_KEY) || "Appearance";
  } catch {
    return "Appearance";
  }
}

function loadSelection(): Pick<State, "selectedProject" | "selectedSession"> {
  try {
    const raw = localStorage.getItem(SELECTION_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Selection is a convenience; start fresh without it.
  }
  return { selectedProject: null, selectedSession: null };
}

let state: State = {
  link: { state: "connecting" },
  loaded: false,
  projects: {},
  worktrees: {},
  agents: {},
  terminals: {},
  epoch: 0,
  snapshots: 0,
  notice: null,
  noticeAction: null,
  git: {},
  view: OPENS_TO,
  review: null,
  reviewFrom: null,
  fanouts: loadFanOuts(),
  compare: null,
  prs: {},
  copies: {},
  queue: {},
  shellRuns: {},
  runUrls: {},
  agentUrls: {},
  machinePorts: {},
  limits: {},
  stalls: {},
  asks: {},
  live: {},
  overrides: {},
  quiet: {},
  logos: {},
  missingProjects: {},
  readerFiles: [],
  preview: null,
  shelf: {},
  fileOpened: {},
  comments: {},
  tagFilter: null,
  queueOpened: null,
  settingsTab: loadSettingsTab(),
  settingsRow: null,
  settingsProject: null,
  machineOf: {},
  repoOf: {},
  hubs: {},
  machineFilter: loadMachineFilter(),
  theme: "default",
  prefs: {},
  mode: "dark",
  minute: Math.floor(Date.now() / 60_000),
  usage: null,
  usageError: null,
  usageElsewhere: {},
  automations: null,
  automationsError: null,
  automationWatch: {},
  automationFixes: {},
  ...loadSelection(),
};

const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

/** The daemon's own names for projects, by id: what an alias stands in for. */
const daemonNames = new Map<string, string>();

/** `p` named by its alias, when it has one. */
function aliased(p: Project, prefs: DesktopPrefs): Project {
  const name = prefs.projectAliases?.[p.repo_path]?.trim() || daemonNames.get(p.id) || p.name;
  return name === p.name ? p : { ...p, name };
}

/** Projects as the daemon sent them, named the way the app shows them: an
 *  alias, set in the desktop prefs, stands in for the daemon's name all
 *  over the app. */
export function fromDaemon(projects: Project[]): Project[] {
  for (const p of projects) daemonNames.set(p.id, p.name);
  return projects.map((p) => aliased(p, state.prefs));
}

/** The name the daemon (and the TUI) uses for `p`, whatever it's called here. */
export function daemonName(p: Project): string {
  return daemonNames.get(p.id) ?? p.name;
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const next = typeof patch === "function" ? patch(state) : patch;
  const was = state;
  state = { ...state, ...next };
  // New aliases rename the projects already here.
  if ("prefs" in next && !("projects" in next)) {
    state = { ...state, projects: Object.fromEntries(Object.entries(state.projects).map(([id, p]) => [id, aliased(p, state.prefs)])) };
  }
  // Opening another machine's thread opens the project it's listed under.
  if (state.selectedProject && projectTwins(state).has(state.selectedProject)) {
    state = { ...state, selectedProject: listedProject(state, state.selectedProject) };
  }
  const sel = next.selectedSession;
  if (sel && "Agent" in sel) {
    // A pick (even on the same row) gives us a new selection. A snapshot
    // keeps the old one, and a relaunch restores its own preview.
    if (sel !== was.selectedSession && !("preview" in next) && state.preview?.files[state.preview.active]?.kind === "web") {
      state = { ...state, preview: null };
    }
    // A thread opened from elsewhere (Waiting, ⌘K) that the machine filter
    // hides brings every machine back into the list.
    if (sel.Agent in state.agents && !onMachine(machineFilterOf(state), state.machineOf[sel.Agent] ?? null)) {
      state = { ...state, machineFilter: null };
    }
  }
  if (state.machineFilter !== was.machineFilter) {
    try {
      localStorage.setItem(MACHINE_FILTER_KEY, state.machineFilter ?? "");
    } catch {
      // The filter is a convenience.
    }
  }
  if ("selectedProject" in next || "selectedSession" in next) {
    try {
      localStorage.setItem(
        SELECTION_KEY,
        JSON.stringify({
          selectedProject: state.selectedProject,
          selectedSession: state.selectedSession,
        }),
      );
    } catch {
      // Ignore: storage may be unavailable.
    }
  }
  if ("settingsTab" in next) {
    try {
      localStorage.setItem(SETTINGS_TAB_KEY, state.settingsTab);
    } catch {
      // The tab is a convenience too.
    }
  }
  listeners.forEach((l) => l());
}

let settingsAsks = 0;

/** Open Settings: on `tab` (else the one open last), and scrolled to `row`,
 *  tinted for a moment, when it's given (a `data-setting` id: settingsRows.ts,
 *  or a key in settings.ts). In Projects, `project` is the card key whose page
 *  opens; without one, a row on the defaults page opens that page, and a
 *  project's row opens the page last shown (else the project you're in). */
export function openSettings(to: { tab?: string; row?: string; project?: string } = {}) {
  setState((s) => ({
    view: "settings",
    settingsTab: to.tab ?? s.settingsTab,
    settingsRow: to.row ? { id: to.row, n: ++settingsAsks } : null,
    settingsProject: settingsPageFor(to, s.settingsProject),
  }));
}

/** Back from Settings to what it covers; false when it isn't open. */
export const fromSettings = () => getState().view === "settings" && (setState({ view: "sessions" }), true);

/** The Projects page to show for an ask (openSettings). */
export function settingsPageFor(to: { row?: string; project?: string }, was: string | null): string | null {
  const row = to.row ?? "";
  if (to.project) return to.project;
  if (PROJECT_DEFAULT_ROWS.includes(row)) return DEFAULTS_PAGE;
  if (!row.startsWith("project-")) return was;
  // A project's row the open page doesn't have: the project you're in.
  if (was === DEFAULTS_PAGE || (was?.startsWith("folder:") && !FOLDER_PAGE_ROWS.includes(row))) return null;
  return was;
}

/** A notice about a setting, with Open to take you to its row. */
export const flashSetting = (notice: string, to: { tab: string; row: string; project?: string }, run?: () => void) =>
  flash(notice, 6000, { label: "Open", run: () => (run?.(), openSettings(to)) });

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The whole state; it is replaced on every change, so derive views with
 *  useMemo keyed on it rather than selecting fresh arrays per render. */
export function useAppState(): State {
  return useSyncExternalStore(subscribe, getState);
}

/** Part of the state, picked by `select`: the component redraws only when
 *  what it picks changes (by `same`; `sameFields` for an object of parts),
 *  not on every change anywhere in the app. */
export function useStore<T>(select: (s: State) => T, same: (a: T, b: T) => boolean = Object.is): T {
  const kept = useRef<{ state: State; select: (s: State) => T; value: T } | null>(null);
  const read = () => {
    const s = getState();
    const k = kept.current;
    if (k && k.state === s && k.select === select) return k.value;
    const next = select(s);
    const value = k && same(k.value, next) ? k.value : next;
    kept.current = { state: s, select, value };
    return value;
  };
  return useSyncExternalStore(subscribe, read);
}

/** Two objects with the same fields, each the same (===). */
export function sameFields<T extends object>(a: T, b: T): boolean {
  const ka = Object.keys(a) as (keyof T)[];
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is(a[k], b[k]));
}

// The notice at the window's foot: flash() puts one up (notices.ts).
export { clearNotice, flash, holdNotice };

export function byId<T extends { id: string }>(rows: T[]): Record<string, T> {
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

/** The state with a removed project gone, and everything under it: the
 *  daemon's database drops its worktrees, tasks and shells in the same
 *  delete but only says the project went. */
export function withoutProject(s: State, id: string): Partial<State> {
  const projects = { ...s.projects };
  delete projects[id];
  const worktrees = Object.fromEntries(Object.entries(s.worktrees).filter(([, w]) => w.project_id !== id));
  const agents = Object.fromEntries(Object.entries(s.agents).filter(([, a]) => a.worktree_id in worktrees));
  const terminals = Object.fromEntries(Object.entries(s.terminals).filter(([, t]) => t.worktree_id in worktrees));
  const sel = s.selectedSession;
  const kept = !sel || ("Agent" in sel ? sel.Agent in agents : sel.Terminal in terminals);
  return {
    projects,
    worktrees,
    agents,
    terminals,
    selectedProject: s.selectedProject === id ? (sortedProjects({ ...s, projects })[0]?.id ?? null) : s.selectedProject,
    selectedSession: kept ? sel : null,
  };
}

/** The state with a removed worktree gone, and its tasks and shells: like a
 *  project, the daemon drops them in the same delete but only says the
 *  worktree went. Kept, they'd linger with no project (a reviewer spawned in
 *  a PR's worktree, still in "While you were away" after the PR merged). */
export function withoutWorktree(s: State, id: string): Partial<State> {
  const worktrees = { ...s.worktrees };
  delete worktrees[id];
  const agents = Object.fromEntries(Object.entries(s.agents).filter(([, a]) => a.worktree_id !== id));
  const terminals = Object.fromEntries(Object.entries(s.terminals).filter(([, t]) => t.worktree_id !== id));
  const sel = s.selectedSession;
  const kept = !sel || ("Agent" in sel ? sel.Agent in agents : sel.Terminal in terminals);
  return { worktrees, agents, terminals, selectedSession: kept ? sel : null };
}

// ---- derived views ----

const NO_TWINS = new Map<string, string>();
let twinsFor: { projects: State["projects"]; machineOf: State["machineOf"]; repoOf?: RepoOf; twins: Map<string, string> } | null = null;

/** Another machine's projects this Mac has too, to this Mac's (remote.ts):
 *  the list shows them as one. */
export function projectTwins(s: Pick<State, "projects" | "machineOf"> & { repoOf?: RepoOf }): Map<string, string> {
  // A state with no other machine (or a test's, without the field) has none.
  if (!s.machineOf || !Object.keys(s.machineOf).length) return NO_TWINS;
  if (!twinsFor || twinsFor.projects !== s.projects || twinsFor.machineOf !== s.machineOf || twinsFor.repoOf !== s.repoOf)
    twinsFor = { projects: s.projects, machineOf: s.machineOf, repoOf: s.repoOf, twins: twins(s) };
  return twinsFor.twins;
}

/** The project a thread's row is listed under: its own, or this Mac's twin
 *  of it. */
export const listedProject = (s: Pick<State, "projects" | "machineOf">, projectId: string): string =>
  projectTwins(s).get(projectId) ?? projectId;

/** The project a thread is listed under: another machine's thread goes under
 *  this Mac's twin of its project, the one the list shows. */
export function threadListedUnder(s: State, agent: Agent): string | undefined {
  const p = projectOfWorktree(s, agent.worktree_id);
  return p && listedProject(s, p.id);
}

/** Projects by priority, and within one, in the order dragged into
 *  (prefs.projectOrder), the rest after them in the daemon's order. Another
 *  machine's project this Mac has too is listed once, as this Mac's. */
export function sortedProjects(s: State): Project[] {
  const joined = projectTwins(s);
  const filter = machineFilterOf(s);
  // A machine's projects are its own, and this Mac's it has a twin of.
  const on = new Set(filter && filter !== HERE ? [...joined].filter(([r]) => s.machineOf[r] === filter).map(([, here]) => here) : []);
  const shown = (p: Project) => onMachine(filter, s.machineOf?.[p.id] ?? null) || on.has(p.id);
  // The assistant's folder is its chat (LeadTalk.tsx), and the chats' is Chats (ChatsList.tsx).
  const daemon = Object.values(s.projects).filter((p) => !joined.has(p.id) && shown(p) && !isAssistant(p) && !isChats(p)).sort(
    (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
  );
  const ordered = pinnedFirst(daemon, s.prefs.projectOrder, (p) => p.repo_path);
  return byPriority(ordered, (p) => s.prefs.projectPriorities?.[p.repo_path]);
}

/** `items` with those named in `order` first, in that order; the rest keep
 *  their places after them. */
export function pinnedFirst<T>(items: T[], order: string[] | undefined, key: (t: T) => string): T[] {
  if (!order?.length) return items;
  const rank = new Map(order.map((k, i) => [k, i]));
  const pinned = items.filter((t) => rank.has(key(t))).sort((a, b) => rank.get(key(a))! - rank.get(key(b))!);
  return [...pinned, ...items.filter((t) => !rank.has(key(t)))];
}

/** The machine filter in force: one for a machine no longer set up is none. */
export function machineFilterOf(s: Pick<State, "machineFilter" | "hubs">): string | null {
  const f = s.machineFilter;
  return f && (f === HERE || (s.hubs && f in s.hubs)) ? f : null;
}

/** Whether a checkout is listed under a project: its own or its twin's, on
 *  the machine the list is filtered to. */
function listedUnder(s: State, w: Worktree, projectId: string): boolean {
  if (w.project_id !== projectId && projectTwins(s).get(w.project_id) !== projectId) return false;
  return onMachine(machineFilterOf(s), s.machineOf?.[w.id] ?? null);
}

/** A project's checkouts, and its twins' on other machines after them. */
export function projectWorktrees(s: State, projectId: string): Worktree[] {
  return Object.values(s.worktrees)
    .filter((w) => listedUnder(s, w, projectId))
    .sort(
      (a, b) =>
        Number(!!s.machineOf?.[a.id]) - Number(!!s.machineOf?.[b.id]) ||
        Number(b.is_main) - Number(a.is_main) ||
        a.sort_order - b.sort_order ||
        a.branch.localeCompare(b.branch),
    );
}

export function projectOfWorktree(s: State, worktreeId: string): Project | undefined {
  const wt = s.worktrees[worktreeId];
  return wt ? s.projects[wt.project_id] : undefined;
}

/** How urgently a session wants attention: lower sorts first. */
export function urgency(a: Agent): number {
  if (a.status === "needs_feedback") return 0;
  if (a.status === "running") return 1;
  if (a.status === "finished" && a.unseen) return 2;
  return 3;
}

/** Every lead's thread, the top lead's too (S17, S26), and those another machine's app started. */
export const leadThreads = (s: Pick<State, "prefs"> & Partial<Pick<State, "agents" | "worktrees" | "projects" | "machineOf">>): Set<string> =>
  withAssistant(withFoundLeads(leadIds(allCards(), s.prefs?.topLead), s), s);

/** Every thread but the leads': a lead is its project's chat (S29), so it's
 *  never listed or counted as a thread. Archived ones too. */
export function threadAgents(s: Pick<State, "agents" | "prefs">): Agent[] {
  return withoutLeads(Object.values(s.agents), leadThreads(s));
}

/** A branch's tasks: those pinned (dragged into place) first, in their
 *  order, then the rest by priority, then the one last prompted first
 *  (threadOrder.ts). */
export function worktreeAgents(s: State, worktreeId: string, archived = false): Agent[] {
  const auto = threadOrder(
    threadAgents(s).filter((a) => a.worktree_id === worktreeId && a.archived === archived),
    s.prefs.taskPriorities,
  );
  return archived ? auto : pinnedFirst(auto, s.prefs.pinnedTasks?.[worktreeId], (a) => a.id);
}

export function worktreeTerminals(s: State, worktreeId: string): TerminalTab[] {
  return Object.values(s.terminals)
    .filter((t) => t.worktree_id === worktreeId)
    .sort((a, b) => a.sort_order - b.sort_order);
}

export function projectAgents(s: State, projectId: string): Agent[] {
  const wts = new Set(
    Object.values(s.worktrees)
      .filter((w) => listedUnder(s, w, projectId))
      .map((w) => w.id),
  );
  return threadAgents(s).filter((a) => !a.archived && wts.has(a.worktree_id));
}

export function waitingAgents(s: State): Agent[] {
  return threadAgents(s)
    .filter((a) => needsYou(a) === "waiting")
    .sort(
      (a, b) =>
        rank(s.prefs.taskPriorities?.[a.id]) - rank(s.prefs.taskPriorities?.[b.id]) ||
        a.status_changed_at - b.status_changed_at,
    );
}

export const STATUS_ORDER: AgentStatus[] = [
  "needs_feedback",
  "running",
  "finished",
  "fresh",
  "terminated",
  "disconnected",
];
