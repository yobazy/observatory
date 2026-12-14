// The one-line notice at the window's foot (Notice.tsx draws it): how long
// it stays, an Undo it may offer, and the pointer resting on it holding it.
import { getState, setState } from "./store.ts";

let noticeTimer: ReturnType<typeof setTimeout> | null = null;

/** Until when the notice up now offers its action (an Undo). */
let actionUntil = 0;
/** When the notice up now is due to go. */
let noticeDue = 0;
/** While the pointer rests on the notice: how long it had left. */
let held: number | null = null;
/** A notice let go of near its end stays this long, to finish reading. */
const READ_MS = 1000;
/** The newest plain notice held back while an action notice was up, shown
 *  once that one goes. */
let pending: { notice: string; ms: number } | null = null;

/** Show `notice` for `ms`; longer for a line that takes reading. A plain
 *  notice doesn't replace one offering an action (an Undo) before that one
 *  is due to go: it waits, and shows when that one goes. A newer one with
 *  an action does replace it. */
export function flash(notice: string, ms = 3500, action: { label: string; run: () => void } | null = null) {
  if (!action && getState().noticeAction && (held !== null || Date.now() < actionUntil)) {
    pending = { notice, ms };
    return;
  }
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = null;
  setState({ notice, noticeAction: action });
  if (held !== null) {
    // Under the pointer: its time starts when the pointer leaves.
    held = ms;
    actionUntil = action ? Infinity : 0;
    return;
  }
  actionUntil = action ? Date.now() + ms : 0;
  noticeDue = Date.now() + ms;
  noticeTimer = setTimeout(clearNotice, ms);
}

/** The pointer resting on the notice (`on`) or leaving it: while it rests,
 *  the notice and its Undo stay; after, they have the time they had left,
 *  and at least a moment to finish reading. */
export function holdNotice(on: boolean) {
  if (on) {
    if (held !== null || !getState().notice) return;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = null;
    held = Math.max(0, noticeDue - Date.now());
    if (getState().noticeAction) actionUntil = Infinity;
    return;
  }
  if (held === null) return;
  const ms = Math.max(held, READ_MS);
  held = null;
  if (!getState().notice) return;
  if (getState().noticeAction) actionUntil = Date.now() + ms;
  noticeDue = Date.now() + ms;
  noticeTimer = setTimeout(clearNotice, ms);
}

/** Take the notice down (it's due, or its action was taken), and show the
 *  plain one that waited for it, if any. */
export function clearNotice() {
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = null;
  actionUntil = 0;
  held = null;
  setState({ notice: null, noticeAction: null });
  const next = pending;
  pending = null;
  if (next) flash(next.notice, next.ms);
}
