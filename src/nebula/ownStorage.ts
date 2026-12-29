// A thread's window shares localStorage with the main one, whose stores keep
// their records in memory and write them whole: two windows writing the same
// record would each undo the other's. So a thread's window keeps its writes
// to itself, except to the records made for more than one window (SHARED).
// main.tsx imports this first: the stores read localStorage as they load.
import { OWN_THREAD } from "./ownThread.ts";

/** What you do in a thread's window that the main one must know of, or that
 *  should be there once the window closes. Each one's every write reads what
 *  storage holds first, or its store takes up another window's change
 *  (`storage` events): one that does neither can't be here. Not here: how a
 *  window looks (widths, folds, where you were reading), and what only the
 *  main window's runners write. */
export const SHARED: ReadonlySet<string> = new Set([
  // What you're writing: words, pastes, picks not sent yet.
  "observatory.drafts",
  "observatory.pastes",
  "observatory.picks.latest",
  "observatory.picks.earlier",
  "observatory.picks.changing",
  // What you've read, kept, marked, answered and put away.
  "observatory.kept",
  "observatory.readTo",
  "observatory.leadChat.seen",
  "observatory.marks",
  "observatory.reminders",
  "observatory.checkins",
  "observatory.answered",
  "observatory.decisions.resolved",
  "observatory.decisions.putAway",
  "observatory.needs.ticked",
  // A lead: its card, what you told its desk, what was done for it.
  "observatory.cards",
  "observatory.leadDesk",
  "observatory.leadActions",
  // The thread's files, the worktrees and threads started from it, and the
  // review it was handed.
  "observatory.shelf",
  "observatory.fileOpened",
  "observatory.createdWorktrees",
  "observatory.lineage",
  "observatory.reviewHandoffs",
]);

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** `real` read through, with writes to anything but `shared` kept here. */
export function keptApart(real: Store, shared: ReadonlySet<string>): Store {
  const mine = new Map<string, string | null>();
  return {
    getItem: (k) => (mine.has(k) ? mine.get(k)! : real.getItem(k)),
    setItem: (k, v) => void (shared.has(k) ? real.setItem(k, v) : mine.set(k, String(v))),
    removeItem: (k) => void (shared.has(k) ? real.removeItem(k) : mine.set(k, null)),
  };
}

/** Call `fn` when another window writes `key`. */
export function onOtherWindow(key: string, fn: () => void) {
  globalThis.addEventListener?.("storage", (e) => (e as StorageEvent).key === key && fn());
}

if (OWN_THREAD) {
  try {
    const own = keptApart(window.localStorage, SHARED);
    // It opens on its thread (store.ts), as one card (splitsStore.ts).
    own.setItem("observatory.selection", JSON.stringify({ selectedProject: null, selectedSession: { Agent: OWN_THREAD } }));
    own.removeItem("observatory.layouts");
    Object.defineProperty(window, "localStorage", { configurable: true, value: own });
  } catch {
    // Without storage there's nothing to keep apart.
  }
}
