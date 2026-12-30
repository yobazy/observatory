// The checkpoint an update's relaunch saves first, and the next launch puts
// back (S115): the view, the selection and the open worktree's cards, the
// inspector, the preview, unsent drafts and where each Read view was
// scrolled. What it holds and how it reads back is updateRelaunch.ts; the file
// itself is relaunch.rs's, so it's on disk before the app goes.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { getState, setState, subscribe, type State } from "./store";
import { restoredTabs, watchTabs } from "./browser";
import { allDrafts, restoreDraft, saveDrafts } from "./drafts";
import { arrangementOf, selfOf, updateArrangement } from "./splitsStore";
import { parseLayouts } from "./splits";
import { getInspector, setInspector } from "./inspectorStore";
import { readInspector } from "./inspector";
import type { PreviewState } from "./preview";
import { liveSelection, readCheckpoint, scrollSpot, type Checkpoint, type ScrollSpot } from "./updateRelaunch";
import { showWorkspace, shownWorkspace } from "./workspaceStore";
import { actedSince, watchInput } from "./userInput";

/** The browser preview's stand-in for relaunch.json. */
const PREVIEW_KEY = "observatory.relaunchCheckpoint";

/** Where each Read view is scrolled, by the card it's in. */
function readerSpots(): Record<string, ScrollSpot> {
  const out: Record<string, ScrollSpot> = {};
  for (const el of document.querySelectorAll<HTMLElement>("[data-card] .rd-scroll")) {
    const card = el.closest<HTMLElement>("[data-card]")?.dataset.card;
    if (!card) continue;
    const top = el.getBoundingClientRect().top;
    const rows = [...el.querySelectorAll<HTMLElement>("[data-n]")].map((r) => ({
      n: Number(r.dataset.n),
      top: r.getBoundingClientRect().top - top + el.scrollTop,
    }));
    const spot = scrollSpot({ top: el.scrollTop, height: el.clientHeight, content: el.scrollHeight }, rows);
    if (spot) out[card] = spot;
  }
  return out;
}

/** What the window shows now, for `version` to open on. */
export function captureCheckpoint(version: string, notes: string[]): Checkpoint {
  const s = getState();
  const wt = selfOf(s).worktree;
  return {
    v: 1,
    at: Date.now(),
    version,
    notes,
    selectedProject: s.selectedProject,
    selectedSession: s.selectedSession,
    view: s.view,
    settingsTab: s.settingsTab,
    settingsProject: s.settingsProject,
    review: s.review,
    reviewFrom: s.reviewFrom,
    compare: s.compare,
    workspace: s.view === "workspace" ? shownWorkspace() : null,
    layout: wt in s.worktrees ? { worktree: wt, arrangement: arrangementOf(wt) } : null,
    inspector: getInspector(),
    preview: s.preview,
    drafts: allDrafts(),
    scroll: readerSpots(),
  };
}

/** Save `cp`; false when it didn't land, and then nothing may relaunch. */
export async function saveCheckpoint(cp: Checkpoint): Promise<boolean> {
  // The drafts are saved on this device too: written now, not in a moment.
  saveDrafts();
  try {
    if (isPreview()) {
      const text = JSON.stringify(cp);
      localStorage.setItem(PREVIEW_KEY, text);
      return localStorage.getItem(PREVIEW_KEY) === text;
    }
    await invoke("save_relaunch_checkpoint", { checkpoint: cp });
    return true;
  } catch (e) {
    console.warn("[nebula] checkpoint", e);
    return false;
  }
}

/** A relaunch that didn't happen: its checkpoint goes. */
export async function dropCheckpoint(): Promise<void> {
  if (isPreview()) return localStorage.removeItem(PREVIEW_KEY);
  await invoke("drop_relaunch_checkpoint").catch(() => {});
}

/** The checkpoint the last run saved, read once. */
export async function takeCheckpoint(): Promise<Checkpoint | null> {
  try {
    if (isPreview()) {
      const raw = localStorage.getItem(PREVIEW_KEY);
      localStorage.removeItem(PREVIEW_KEY);
      return readCheckpoint(JSON.parse(raw ?? "null"), Date.now());
    }
    return readCheckpoint(await invoke("take_relaunch_checkpoint"), Date.now());
  } catch {
    return null;
  }
}

/** How long a checkpoint waits for the daemon's list before giving up:
 *  one that landed hours later would cover newer work. */
const RESTORE_WAIT_MS = 30_000;

/** Once the daemon's list has landed (true), or after `ms` without it. A
 *  selection put back before it could be replaced by the first thread. */
function whenLoaded(ms: number): Promise<boolean> {
  return new Promise((done) => {
    if (getState().loaded) return done(true);
    const off = subscribe(() => {
      if (!getState().loaded) return;
      off();
      window.clearTimeout(late);
      done(true);
    });
    const late = window.setTimeout(() => {
      off();
      done(false);
    }, ms);
  });
}

/** Put the window back as `cp` saw it. Drafts go back at once, so a reply
 *  box opening first finds its own; the rest once the threads are in, unless
 *  that takes over 30 s, or you've clicked, typed or changed the view
 *  meanwhile (the daemon's first list may move the selection by itself, so
 *  a moved selection alone can't say it was you). Only a thread and project
 *  that still exist are selected, as client.ts does with a Snapshot. */
export async function restoreCheckpoint(cp: Checkpoint) {
  for (const [id, text] of Object.entries(cp.drafts)) restoreDraft(id, text);
  watchInput();
  const at = Date.now();
  const view = getState().view;
  if (!(await whenLoaded(RESTORE_WAIT_MS)) || actedSince(at) || getState().view !== view) return;
  const s = getState();
  const live = liveSelection(cp, { project: (id) => id in s.projects, agent: (id) => id in s.agents, terminal: (id) => id in s.terminals });
  if (cp.workspace) showWorkspace(cp.workspace);
  setState((s) => ({
    ...live,
    view: cp.view as State["view"],
    settingsTab: cp.settingsTab ?? s.settingsTab,
    settingsProject: cp.settingsProject,
    review: cp.review,
    reviewFrom: cp.reviewFrom,
    compare: cp.compare,
    preview: restoredTabs(cp.preview as PreviewState | null) ?? s.preview,
  }));
  watchTabs();
  // Read the way a saved one is, so a bad one is left out.
  const layout = cp.layout && parseLayouts(JSON.stringify({ [cp.layout.worktree]: cp.layout.arrangement }))[cp.layout.worktree];
  if (cp.layout && layout && cp.layout.worktree in s.worktrees) updateArrangement(cp.layout.worktree, () => layout);
  if (cp.inspector) setInspector(readInspector({ getItem: () => JSON.stringify(cp.inspector) }, "checkpoint"));
  restoreScroll(cp.scroll);
}

/** Scroll each Read view back once its entry is on the page: the thread
 *  loads after the launch, so this waits for it, a while. A view at its
 *  end follows new replies by itself. */
function restoreScroll(spots: Record<string, ScrollSpot>) {
  const left = new Map(Object.entries(spots).flatMap(([card, s]) => ("n" in s ? [[card, s] as const] : [])));
  const until = Date.now() + 15_000;
  const tick = () => {
    for (const [card, spot] of left) {
      const el = document.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"] .rd-scroll`);
      const row = el?.querySelector<HTMLElement>(`[data-n="${spot.n}"]`);
      if (!el || !row) continue;
      el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - spot.offset;
      left.delete(card);
    }
    if (left.size && Date.now() < until) window.setTimeout(tick, 250);
  };
  if (left.size) window.setTimeout(tick, 250);
}
