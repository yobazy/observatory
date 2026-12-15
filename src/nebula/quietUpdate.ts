// Updates that apply themselves (S115): once a new version is installed, the
// app relaunches into it at a quiet moment, without asking, and opens again
// where you were. This is the part that decides: when a moment is quiet, what
// the checkpoint saved before the relaunch holds, and reading it back. No app
// imports, so its tests run under plain Node; quietUpdateRunner.ts watches the
// window and checkpoint.ts saves and restores.

/** No key, click or mouse move this long (anywhere on the Mac, where it can
 *  say; else in the window): you've stepped away. */
export const IDLE_MS = 2 * 60_000;
/** Typing into a terminal this recently: you may be mid-command. */
export const TERMINAL_MS = 2 * 60_000;
/** Never this soon after a launch: the app is still settling. */
export const LAUNCH_MS = 60_000;
/** A window resize this recent is still going on. */
export const RESIZE_MS = 2_000;
/** A checkpoint older than this is left from a relaunch that never came. */
export const CHECKPOINT_MS = 10 * 60_000;

export type InstallMode = "quiet" | "ask";

/** Settings › Updates › Install updates: at a quiet moment unless you chose
 *  to be asked. */
export function installMode(prefs: { installUpdates?: string }): InstallMode {
  return prefs.installUpdates === "ask" ? "ask" : "quiet";
}

/** What the window says about this moment. Times are ms, as Date.now(). */
export interface Moment {
  now: number;
  launchedAt: number;
  /** The window can't be seen: closed to the menu bar, minimised or covered. */
  hidden: boolean;
  /** The window has focus but the page doesn't: the in-app browser or a
   *  mockup (child webviews) has it, and they say nothing of their input. */
  elsewhere: boolean;
  /** How long the Mac has had no key, click or mouse move (macOS); null
   *  where it can't say, and then the window's own input counts. */
  systemIdleMs: number | null;
  /** The last key, click, pointer move or scroll anywhere in the window. */
  lastInputAt: number;
  /** The last key typed into an in-app terminal. */
  lastTerminalAt: number;
  lastResizeAt: number;
  /** A button is held: a drag (a split, a column, a card) may be on. */
  pointerDown: boolean;
  /** Every place unsent text could be, on screen or not. */
  composers: Composer[];
  /** A dialog, sheet, menu or palette is showing, or a native file picker is open. */
  dialogOpen: boolean;
}

/** Somewhere text waits to be sent: a reply box or composer in the page,
 *  the field you're in, Quick entry's box, or a thread's saved draft. */
export interface Composer {
  kind: "box" | "field" | "quick" | "draft";
  text: string;
  /** On screen now: rendered in the page, or Quick entry's window open. */
  shown: boolean;
}

/** Whether text you're writing could be cut off. Only a composer on screen
 *  counts: a saved draft in a thread that isn't showing is kept across the
 *  relaunch by the checkpoint and is back in its box after. */
export function writing(composers: Composer[]): boolean {
  return composers.some((c) => c.shown && c.text.trim() !== "");
}

export type Wait = "launching" | "dragging" | "unsent" | "dialog" | "terminal" | "in use";
export type Verdict = { go: "now" } | { go: "wait"; why: Wait };

/** Whether to relaunch now. Every rule has to pass; when in doubt, wait. */
export function quietMoment(m: Moment): Verdict {
  const wait = (why: Wait): Verdict => ({ go: "wait", why });
  if (m.now - m.launchedAt < LAUNCH_MS) return wait("launching");
  if (m.pointerDown || m.now - m.lastResizeAt < RESIZE_MS) return wait("dragging");
  if (writing(m.composers)) return wait("unsent");
  if (m.dialogOpen) return wait("dialog");
  if (m.now - m.lastTerminalAt < TERMINAL_MS) return wait("terminal");
  if (m.elsewhere) return wait("in use");
  // Only away, never just behind another app: a relaunch can bring the app
  // to the front, and it mustn't take focus from what you're doing.
  const idle = (m.systemIdleMs ?? m.now - m.lastInputAt) >= IDLE_MS;
  return m.hidden || idle ? { go: "now" } : wait("in use");
}

// ---- one try per version ----

/** What became of automatic relaunches, kept across launches: the version
 *  last relaunched into by itself, and one that didn't take. */
export interface Tries {
  tried: string | null;
  failed: string | null;
}

/** An update relaunches by itself once at most: a relaunch that came back on
 *  the old version (a bundle that didn't change, a latest.json ahead of the
 *  release) would otherwise download, install and relaunch again and again. */
export function mayRelaunch(version: string, tries: Tries): boolean {
  return tries.tried !== version && tries.failed !== version;
}

/** At launch, after a relaunch aimed at `target`: whether `current` is it.
 *  Null when there was no relaunch, or no version to compare (the preview). */
export function landed(target: string | null, current: string | null): "updated" | "failed" | null {
  if (!target || current === null) return null;
  return target === current ? "updated" : "failed";
}

/** The version a relaunch aimed at, written just before it ({target, at}),
 *  when that was within CHECKPOINT_MS of `now`. */
export function relaunchTarget(raw: string | null, now: number): string | null {
  try {
    const o = obj(JSON.parse(raw ?? "null"));
    const target = str(o?.target);
    return target && typeof o?.at === "number" && now - o.at <= CHECKPOINT_MS && o.at - now <= 60_000 ? target : null;
  } catch {
    return null;
  }
}

/** The part of a saved selection that still exists: a thread the daemon no
 *  longer has, or a project gone, is left as the launch found it. */
export function liveSelection(
  cp: Pick<Checkpoint, "selectedProject" | "selectedSession">,
  has: { project: (id: string) => boolean; agent: (id: string) => boolean; terminal: (id: string) => boolean },
): Partial<Pick<Checkpoint, "selectedProject" | "selectedSession">> {
  const out: Partial<Pick<Checkpoint, "selectedProject" | "selectedSession">> = {};
  const sel = cp.selectedSession;
  if (sel && ("Agent" in sel ? has.agent(sel.Agent) : has.terminal(sel.Terminal))) out.selectedSession = sel;
  if (cp.selectedProject && has.project(cp.selectedProject)) out.selectedProject = cp.selectedProject;
  return out;
}

// ---- the checkpoint ----

/** Where a Read view was scrolled: at the end (it follows new replies), or
 *  with entry `n` `offset` px below the top of the view. */
export type ScrollSpot = { end: true } | { n: number; offset: number };

/** What the window showed, saved before a relaunch and put back after it.
 *  Most of the layout is saved as it changes anyway (columns, the inspector,
 *  each worktree's cards, the selection); this holds what isn't, and the
 *  open worktree's cards and the selection again, so the relaunch lands on
 *  them even if the last write hadn't reached the disk. */
export interface Checkpoint {
  v: 1;
  at: number;
  /** The version being started, and its notes, for the toast after. */
  version: string;
  notes: string[];
  selectedProject: string | null;
  selectedSession: { Agent: string } | { Terminal: string } | null;
  /** The main view (store.ts `view`) and what it was open on. */
  view: string;
  settingsTab: string | null;
  settingsProject: string | null;
  review: string | null;
  reviewFrom: string | null;
  compare: string | null;
  /** The open worktree's cards (splits.ts). */
  layout: { worktree: string; arrangement: unknown } | null;
  /** The inspector (inspector.ts): open, its tab and width. */
  inspector: unknown;
  /** Files open in the preview (preview.ts). */
  preview: unknown;
  /** Unsent reply-box text, by agent. */
  drafts: Record<string, string>;
  /** Each Read view's place, by its card id. */
  scroll: Record<string, ScrollSpot>;
}

/** The main views a checkpoint may put back: store.ts's `view`. One this
 *  build doesn't know reads as the threads. */
const VIEWS = [
  "sessions",
  "usage",
  "activity",
  "automations",
  "ideas",
  "settings",
  "review",
  "compare",
  "dispatch",
  "uncommitted",
  "inbox",
  "metrics",
  "matrix",
  "stages",
  "threads",
];

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function session(v: unknown): Checkpoint["selectedSession"] {
  const o = obj(v);
  if (o && str(o.Agent)) return { Agent: o.Agent as string };
  if (o && str(o.Terminal)) return { Terminal: o.Terminal as string };
  return null;
}

function spot(v: unknown): ScrollSpot | null {
  const o = obj(v);
  if (!o) return null;
  if (o.end === true) return { end: true };
  return Number.isFinite(o.n) && Number.isFinite(o.offset) ? { n: o.n as number, offset: o.offset as number } : null;
}

/** A saved checkpoint, read back: null when it isn't one, or is older than
 *  CHECKPOINT_MS at `now`. Anything in it that doesn't read is left out, so
 *  one bad field costs only itself. */
export function readCheckpoint(raw: unknown, now: number): Checkpoint | null {
  const o = obj(raw);
  if (!o || o.v !== 1 || typeof o.at !== "number" || !str(o.version)) return null;
  if (now - o.at > CHECKPOINT_MS || o.at - now > 60_000) return null;
  const layout = obj(o.layout);
  const drafts: Record<string, string> = {};
  for (const [id, text] of Object.entries(obj(o.drafts) ?? {})) if (typeof text === "string" && text.trim()) drafts[id] = text;
  const scroll: Record<string, ScrollSpot> = {};
  for (const [card, s] of Object.entries(obj(o.scroll) ?? {})) {
    const at = spot(s);
    if (at) scroll[card] = at;
  }
  return {
    v: 1,
    at: o.at,
    version: o.version as string,
    notes: Array.isArray(o.notes) ? o.notes.filter((n): n is string => typeof n === "string") : [],
    selectedProject: str(o.selectedProject),
    selectedSession: session(o.selectedSession),
    view: typeof o.view === "string" && VIEWS.includes(o.view) ? o.view : "sessions",
    settingsTab: str(o.settingsTab),
    settingsProject: str(o.settingsProject),
    review: str(o.review),
    reviewFrom: str(o.reviewFrom),
    compare: str(o.compare),
    layout: layout && str(layout.worktree) && obj(layout.arrangement) ? { worktree: layout.worktree as string, arrangement: layout.arrangement } : null,
    inspector: obj(o.inspector),
    preview: obj(o.preview),
    drafts,
    scroll,
  };
}

/** Where a Read view is: at its end (within 40px), else the first entry
 *  whose top is in view, and how far below the view's top it sits. `rows`
 *  are the entries' tops in the scrolled content, in order. */
export function scrollSpot(view: { top: number; height: number; content: number }, rows: { n: number; top: number }[]): ScrollSpot | null {
  if (view.content - view.top - view.height < 40) return { end: true };
  const first = rows.find((r) => r.top >= view.top) ?? rows[rows.length - 1];
  return first ? { n: first.n, offset: first.top - view.top } : null;
}

// ---- after the relaunch ----

/** The version an update installed, kept until a launch shows it's running,
 *  so quitting by hand gets the toast too. */
export interface Installed {
  version: string;
  notes: string[];
}

/** The toast to show at launch: the version installed, when it's the one
 *  running now (`current`; null in the browser preview, which has none). */
export function updatedTo(raw: string | null, current: string | null): Installed | null {
  try {
    const o = obj(JSON.parse(raw ?? "null"));
    const version = str(o?.version);
    if (!o || !version || (current !== null && version !== current)) return null;
    return { version, notes: Array.isArray(o.notes) ? o.notes.filter((n): n is string => typeof n === "string") : [] };
  } catch {
    return null;
  }
}
