// Keeps the Made index (madeIndex.ts) for ⌘K: fed by every thread the Read
// view reads (its replies' files) and every file the preview opens for a
// thread, and read with each task's shelf (shelf.ts) folded in. Remembered
// per Mac in localStorage: which files you were shown is this app's note.
import { isPreview } from "./client";
import { getState, type State } from "./store";
import { addFrom, addPaths, addSeen, readIndex, toStored, type MadeEntry, type MadeItem } from "./madeIndex";
import type { Agent } from "./types";

const KEY = "observatory.made";
/** A burst of reads writes once. */
const SAVE_AFTER = 2_000;

function load(): MadeItem[] {
  try {
    return readIndex(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return [];
  }
}

let index: MadeItem[] = load();
let timer: ReturnType<typeof setTimeout> | undefined;

function put(next: MadeItem[]) {
  if (next === index) return;
  index = next;
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(toStored(index)));
    } catch {
      // A convenience: without storage it lasts until the app quits.
    }
  }, SAVE_AFTER);
}

/** Entries read already: a thread read again keeps the ones it had (merge,
 *  transcript.ts), so only new ones are looked through. */
const read = new WeakSet<MadeEntry>();

/** A thread's replies, as the Read view has them: the files they name. */
export function noteMadeFrom(agent: Pick<Agent, "id" | "worktree_id">, entries: MadeEntry[]) {
  const fresh = entries.filter((e) => !read.has(e));
  if (!fresh.length) return;
  fresh.forEach((e) => read.add(e));
  put(addFrom(index, agent.id, fresh, getState().worktrees[agent.worktree_id]?.path ?? ""));
}

/** Files the preview opened for `thread`, now. */
export function noteMadePaths(thread: string, paths: string[]) {
  put(addPaths(index, thread, paths, Date.now()));
}

/** Everything made, newest first: the index with each task's shelf in it. */
export function madeNow(s: Pick<State, "shelf">): MadeItem[] {
  return addSeen(
    index,
    Object.entries(s.shelf).flatMap(([thread, items]) => items.map((i) => ({ path: i.path, thread, at: i.at }))),
  );
}

// The browser preview has no logs: its demo threads' replies stand in.
if (isPreview()) void import("./mockMade").then((m) => m.seedMade((agent, entries) => noteMadeFrom(agent, entries)));
