// Each worktree's arrangement of cards (splits.ts), remembered across thread
// switches and launches in localStorage beside the other per-project things
// only this app knows (observatory.lastSessions). Threads in one worktree
// share it: its cards follow whichever of them is open. Here too, what the
// band, the keys and the cards ask of it.
import { allLanded } from "./landed";
import { useSyncExternalStore } from "react";
import { getState, subscribe as subscribeApp, type State } from "./store";
import { onPaneRequest, paneMode, rememberPaneMode, shownChanged, tellShown } from "./pane";
import {
  arrangementFor,
  cardById,
  cardsOf,
  closeCard,
  focusCard,
  focusedCard,
  neighbour,
  newCardId,
  parseLayouts,
  resizeSplit,
  setCard,
  splitCard,
  type Arrangement,
  type Card,
  type CardView,
  type Dir,
  type Edge,
} from "./splits";

const KEY = "observatory.layouts";
/** With no thread open there's still a pane; it isn't saved. */
const NONE = "none";

function load(): Record<string, Arrangement> {
  try {
    return parseLayouts(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

let saved = load();
/** Arrangements in use this session, saved or not (NONE, defaults). */
const live = new Map<string, Arrangement>();
const listeners = new Set<() => void>();
const notify = () => {
  listeners.forEach((f) => f());
  shownChanged();
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

function save(s: State) {
  // Worktrees that are gone, once nebula has said what exists.
  if (allLanded(s)) for (const wt of Object.keys(saved)) if (!(wt in s.worktrees)) delete saved[wt];
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // A convenience: without storage it lasts until the app quits.
  }
}

/** The open thread, as the cards see it: its agent (if it is one) and its worktree. */
export function selfOf(s: State): { agent: string | null; worktree: string } {
  const sel = s.selectedSession;
  if (!sel) return { agent: null, worktree: NONE };
  if ("Agent" in sel) return { agent: sel.Agent, worktree: s.agents[sel.Agent]?.worktree_id ?? NONE };
  return { agent: null, worktree: s.terminals[sel.Terminal]?.worktree_id ?? NONE };
}

export function arrangementOf(wt: string): Arrangement {
  let a = live.get(wt);
  if (!a) {
    const s = getState();
    a = arrangementFor(saved, wt, paneMode(), (id) => !!s.agents[id] && !s.agents[id].archived);
    live.set(wt, a);
  }
  return a;
}

export function updateArrangement(wt: string, fn: (a: Arrangement) => Arrangement) {
  const before = arrangementOf(wt);
  const after = fn(before);
  if (after === before) return;
  live.set(wt, after);
  if (wt !== NONE) {
    saved[wt] = after;
    save(getState());
  }
  notify();
  // Once whatever asked for this has opened its page too.
  queueMicrotask(settle);
}

/** A lone card left on the browser or a preview with nothing open in it
 *  (the app relaunched, the page opened outside the app or can't open on a
 *  phone, the preview was closed from another worktree) shows the thread
 *  again, rather than an empty card where the thread was. */
function settle() {
  if (getState().preview) return;
  const wt = current();
  const [only, more] = cardsOf(arrangementOf(wt).root);
  if (!more && slot(only.view) === "preview") updateArrangement(wt, (a) => setCard(a, only.id, { view: paneMode() }));
}

const current = () => selfOf(getState()).worktree;

/** The open thread's worktree's arrangement. */
export function useArrangement(): { wt: string; arr: Arrangement } {
  const wt = useSyncExternalStore(subscribe, () => current());
  const arr = useSyncExternalStore(subscribe, () => arrangementOf(wt));
  return { wt, arr };
}

// Which arrangement is current follows the selection, so the hook above
// re-reads on any app state change too.
subscribeApp(() => {
  settle();
  notify();
});

// ---- what a card shows, for the open thread ----

/** One panel each: the preview hosts the browser too, so the two are one slot. */
const slot = (v: CardView) => (v === "browser" ? "preview" : v);

/** The card that shows `view` for `thread` (null: the open thread). Cards
 *  pinned to the open thread count as following it. */
export function cardShowing(arr: Arrangement, view: CardView, thread: string | null, self: string | null): Card | undefined {
  const whose = (c: Card) => (c.thread && c.thread !== self ? c.thread : null);
  return cardsOf(arr.root).find((c) => slot(c.view) === slot(view) && whose(c) === thread);
}

/** Below this the pane shows one card at a time (narrow windows, the phone),
 *  set by the canvas as it lays out. */
let narrow = false;
export const setNarrow = (n: boolean) => {
  narrow = n;
};

/** Whether the open thread's `view` is on screen now. */
export function showing(view: CardView): boolean {
  const s = getState();
  const arr = arrangementOf(current());
  if (narrow) return slot(focusedCard(arr).view) === slot(view);
  return !!cardShowing(arr, view, null, selfOf(s).agent);
}

/** Show `view` in card `id`. If another card already shows it, that card
 *  closes and its space goes to its neighbour: the view moves here. */
export function showIn(id: string, view: CardView, thread?: string) {
  const s = getState();
  const self = selfOf(s).agent;
  const t = thread && thread !== self ? thread : null;
  updateArrangement(current(), (a) => {
    const other = view === "empty" ? undefined : cardShowing(a, view, t, self);
    let next = a;
    if (other && other.id !== id) next = closeCard(next, other.id);
    return focusCard(setCard(next, id, { view, thread: t ?? undefined }), id);
  });
}

/** The band's views: open `view` in the focused card, or focus the card
 *  already showing it. Read or Terminal is this device's choice from now on. */
export function openView(view: CardView) {
  if (view === "read" || view === "terminal") rememberPaneMode(view);
  const s = getState();
  const arr = arrangementOf(current());
  // One card at a time (narrow) too: focusing the card brings it up, and
  // the cards out of sight keep their places for when the window widens.
  const there = cardShowing(arr, view, null, selfOf(s).agent);
  if (there) return updateArrangement(current(), (a) => focusCard(a, there.id));
  showIn(focusedCard(arr).id, view);
}

/** ⌘D and ⇧⌘D, and a card's menu: a new empty card beside card `id`, which
 *  offers what to show in it. */
export function splitAt(id: string | null, edge: Edge, card: Omit<Card, "id"> = { view: "empty" }): boolean {
  const arr = arrangementOf(current());
  const at = id ?? focusedCard(arr).id;
  const next = splitCard(arr, at, edge, { ...card, id: newCardId() });
  if (next === arr) return false;
  updateArrangement(current(), () => next);
  return true;
}

/** A view dragged from the band onto a card: beside it at an edge, or in
 *  its place in the middle. A view already shown elsewhere moves. */
export function dropView(view: CardView, target: string, zone: Edge | "center") {
  if (zone === "center") return showIn(target, view);
  const s = getState();
  const self = selfOf(s).agent;
  updateArrangement(current(), (a) => {
    const other = cardShowing(a, view, null, self);
    if (other?.id === target) return a;
    const base = other && cardsOf(a.root).length > 1 ? closeCard(a, other.id) : a;
    if (!cardById(base, target)) return a;
    const id = newCardId();
    const split = splitCard(base, target, zone, { id, view });
    // Four cards already: it takes the target's place instead.
    return split === base ? focusCard(setCard(base, target, { view, thread: undefined }), target) : split;
  });
}

export const closeCardById = (id: string) => updateArrangement(current(), (a) => closeCard(a, id));
export const focusCardById = (id: string) => updateArrangement(current(), (a) => (a.focus === id ? a : focusCard(a, id)));
export const resizeAt = (path: string, ratio: number) => updateArrangement(current(), (a) => resizeSplit(a, path, ratio));

/** ⌥⌘ and an arrow: the next card that way. Returns its id, or null at the edge. */
export function focusToward(dir: Dir): string | null {
  const arr = arrangementOf(current());
  const next = neighbour(arr, focusedCard(arr).id, dir);
  if (next) focusCardById(next);
  return next;
}

/** A preview closed: a card left without one goes back to the thread, the
 *  way the preview used to close back to the terminal. */
export function previewClosed() {
  const arr = arrangementOf(current());
  const c = cardsOf(arr.root).find((c) => slot(c.view) === "preview");
  if (!c) return;
  if (cardsOf(arr.root).length > 1) closeCardById(c.id);
  else updateArrangement(current(), (a) => setCard(a, c.id, { view: paneMode() }));
}

// Something asked for Read or the terminal (a row's "Answer", a moment
// replayed, a file sent to the reply): show it, once a thread picked in the
// same breath is open, so it lands in that thread's cards.
onPaneRequest((m) => queueMicrotask(() => openView(m)));
tellShown(() => (showing("read") ? "read" : "terminal"));
