// Restarting into an update: once you've said Update and it has downloaded,
// the app relaunches and opens again where you were. This is the part that
// decides what the checkpoint saved before the relaunch holds, reading it
// back, and whether the relaunch landed. No app imports, so its tests run
// under plain Node; checkpoint.ts saves and restores.

/** A checkpoint older than this is left from a relaunch that never came. */
export const CHECKPOINT_MS = 10 * 60_000;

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
  /** The workspace whose page is up. */
  workspace: string | null;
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
  "home",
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
  "workspace",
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
    view: typeof o.view === "string" && VIEWS.includes(o.view) && (o.view !== "workspace" || str(o.workspace)) ? o.view : "sessions",
    settingsTab: str(o.settingsTab),
    settingsProject: str(o.settingsProject),
    review: str(o.review),
    reviewFrom: str(o.reviewFrom),
    compare: str(o.compare),
    workspace: str(o.workspace),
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
