// The inspector: a panel on the right of the main pane with a thread's
// changes, files, pull request, servers, plan and details (Inspector.tsx). Here, what it
// remembers per window, how wide it may be, and when its toggle shows a
// count. No app imports, so tests can reach it.

export type InspectorTab = "changes" | "files" | "pr" | "servers" | "plan" | "details";

export const INSPECTOR_TABS: InspectorTab[] = ["changes", "files", "pr", "servers", "plan", "details"];

export interface InspectorPrefs {
  open: boolean;
  width: number;
  tab: InspectorTab;
}

export const INSPECTOR_WIDTH = { initial: 320, min: 240 };
/** The conversation beside it never gets less than this. */
export const CONVERSATION_MIN = 360;
/** Below this window width it lies over the conversation instead. */
export const OVERLAY_BELOW = 1000;

export const DEFAULT_INSPECTOR: InspectorPrefs = { open: false, width: INSPECTOR_WIDTH.initial, tab: "changes" };

const storageKey = (windowLabel: string) => `observatory.inspector.${windowLabel}`;

/** What this window last had: open or not, how wide, which tab. Anything
 *  missing or garbled falls back to the default, field by field. */
export function readInspector(storage: Pick<Storage, "getItem"> | undefined, windowLabel: string): InspectorPrefs {
  let raw: unknown = null;
  try {
    raw = JSON.parse(storage?.getItem(storageKey(windowLabel)) ?? "null");
  } catch {
    raw = null;
  }
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const width = typeof r.width === "number" && Number.isFinite(r.width) ? Math.max(INSPECTOR_WIDTH.min, Math.round(r.width)) : DEFAULT_INSPECTOR.width;
  return {
    open: r.open === true,
    width,
    tab: INSPECTOR_TABS.includes(r.tab as InspectorTab) ? (r.tab as InspectorTab) : DEFAULT_INSPECTOR.tab,
  };
}

export function writeInspector(storage: Pick<Storage, "setItem"> | undefined, windowLabel: string, prefs: InspectorPrefs) {
  try {
    storage?.setItem(storageKey(windowLabel), JSON.stringify(prefs));
  } catch {
    // A convenience: it starts closed next launch.
  }
}

export interface InspectorFit {
  /** The width it's drawn at. */
  width: number;
  /** Lying over the conversation rather than beside it. */
  overlay: boolean;
  /** The widest a drag may make it. */
  max: number;
}

/** How the panel lays out in a main pane `paneWidth` wide, in a window
 *  `windowWidth` wide: beside the conversation, from 240px up to half the
 *  window, leaving the conversation 360px. In a narrow window, or a pane
 *  with no room for both, it lies over the conversation instead, at the
 *  width asked for but inside the pane. */
export function fitInspector(asked: number, paneWidth: number, windowWidth: number): InspectorFit {
  const besideMax = Math.min(Math.floor(windowWidth / 2), paneWidth - CONVERSATION_MIN);
  if (windowWidth >= OVERLAY_BELOW && besideMax >= INSPECTOR_WIDTH.min) {
    return { width: Math.max(INSPECTOR_WIDTH.min, Math.min(asked, besideMax)), overlay: false, max: besideMax };
  }
  // Over the conversation: a strip of it stays visible on the left.
  const overMax = Math.min(paneWidth, Math.max(INSPECTOR_WIDTH.min, Math.min(Math.floor(windowWidth / 2), paneWidth - 48)));
  return { width: Math.min(overMax, Math.max(INSPECTOR_WIDTH.min, asked)), overlay: true, max: overMax };
}

// ---- the toggle's count ----

/** What the toggle compares: a worktree's git state as far as changes go. */
export interface ChangeState {
  head: string | null;
  files: number;
  insertions: number;
  deletions: number;
  /** Commits the main branch lacks; null on the main checkout. */
  commits: number | null;
}

export const sameChanges = (a: ChangeState, b: ChangeState) =>
  a.head === b.head && a.files === b.files && a.insertions === b.insertions && a.deletions === b.deletions && a.commits === b.commits;

/** The count on the closed panel's toggle: how much changed in the checkout
 *  since it was last seen (open, or first shown in this window), once the
 *  thread's turn is over. Uncommitted files when there are any; otherwise
 *  the commits it added. Zero while the turn runs, or with nothing new. */
export function unseenCount(seen: ChangeState | undefined, now: ChangeState, turnOver: boolean): number {
  if (!seen || !turnOver || sameChanges(seen, now)) return 0;
  if (now.files > 0) return now.files;
  const added = (now.commits ?? 0) - (seen.commits ?? 0);
  return added > 0 ? added : now.head !== seen.head ? 1 : 0;
}
