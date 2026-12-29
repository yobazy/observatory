// How far you've read each thread in the Read view, remembered across
// launches, so coming back to it says where the new part starts and folds
// away the turns you've already been through. The storage is a convenience;
// the plan for what to show is kept free of the app so its tests run under
// plain Node.

const KEY = "observatory.readTo";

/** How much an entry says, so one that grew after you saw it (a reply that
 *  kept being written, a run of steps that went on) reads as new. */
export function entrySize(e: Sized): number {
  return e.text.length + (e.steps?.length ?? 0) + (e.thought?.text.length ?? 0);
}

/** What an entry's size is read from. */
interface Sized {
  text: string;
  steps?: unknown[];
  thought?: { text: string };
}

/** Each thread's last seen entry: its number, or [number, size] now that
 *  the size is kept too. */
function load(): Record<string, number | [number, number]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** The last entry you saw in `agentId`'s thread and its size then (null
 *  when not known), or null if never opened. */
export function readAt(agentId: string): { n: number; size: number | null } | null {
  const v = load()[agentId];
  if (typeof v === "number") return { n: v, size: null };
  if (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number") return { n: v[0], size: v[1] };
  return null;
}

export function markRead(agentId: string, n: number, size: number) {
  try {
    const all = load();
    const was = all[agentId];
    if (Array.isArray(was) && was[0] === n && was[1] === size) return;
    all[agentId] = [n, size];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Without storage every thread opens as if read.
  }
}

interface Seen extends Partial<Sized> {
  n: number;
  kind: string;
}

/** What folds away over the turns shown: `foldTo` is the first entry still
 *  shown (null when they all are), `turns` how many are before it. */
export interface Fold {
  foldTo: number | null;
  turns: number;
}

/** The fold after the `count` turns before `foldTo` come in above it. */
export function earlierPage(entries: { n: number; kind: string }[], foldTo: number, count: number): Fold {
  const starts = entries.flatMap((e, i) => (e.kind === "you" && e.n < foldTo ? [i] : []));
  // What was said before your first message counts as a turn, as in readPlan.
  const lead = starts[0] === 0 ? 0 : 1;
  if (starts.length + lead <= count) return { foldTo: null, turns: 0 };
  return { foldTo: entries[starts[starts.length - count]].n, turns: starts.length - count + lead };
}

/** Where the Read view's "since you left" line goes and what folds above
 *  it. `unread` is the first entry after `seen` (null when nothing is new,
 *  or the thread was never opened); `foldTo` is the first entry still shown,
 *  so the turns before it read as "N earlier turns". A turn starts at one of
 *  your messages. The last `keep` turns stay open, and so does the turn the
 *  unread part starts in. Given `seenSize`, the entry you saw last is unread
 *  itself if it has grown since. */
export function readPlan(
  entries: Seen[],
  seen: number | null,
  keep = 2,
  seenSize: number | null = null,
): { unread: number | null } & Fold {
  const grew = (e: Seen) => e.n === seen && seenSize !== null && entrySize({ ...e, text: e.text ?? "" }) > seenSize;
  const unreadAt = seen === null ? -1 : entries.findIndex((e) => e.n > seen || grew(e));
  const unread = unreadAt > 0 ? entries[unreadAt].n : null;
  const starts = entries.flatMap((e, i) => (e.kind === "you" ? [i] : []));
  // The turn the unread part begins in starts at the message before it.
  const unreadTurn = unreadAt > 0 ? starts.filter((i) => i <= unreadAt).pop() ?? 0 : entries.length;
  const lastKept = starts.length > keep ? starts[starts.length - keep] : 0;
  const from = Math.min(unreadTurn, lastKept);
  const turns = starts.filter((i) => i < from).length + (starts[0] > 0 && from > 0 ? 1 : 0);
  return { unread, foldTo: from > 0 && turns > 0 ? entries[from].n : null, turns };
}

/** Where you looked away from a thread you had open: its last entry and
 *  that entry's size. */
export interface LeftAt {
  n: number;
  size: number;
}

export function leftAt(entries: (Sized & { n: number })[]): LeftAt | null {
  const last = entries[entries.length - 1];
  return last ? { n: last.n, size: entrySize(last) } : null;
}

/** The first entry that came or grew while you were away from an open
 *  thread, or null if nothing did. */
export function missedFrom(entries: (Sized & { n: number })[], left: LeftAt | null): number | null {
  if (!left) return null;
  const was = entries.find((e) => e.n === left.n);
  if (was && entrySize(was) > left.size) return was.n;
  return entries.find((e) => e.n > left.n)?.n ?? null;
}
