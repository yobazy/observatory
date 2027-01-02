// The chat's glide (S109): when rows come, go or change size, the rows that
// moved slide from where they were to where they are now on the spring
// (motion.ts), instead of jumping. This is the part that decides, with no
// DOM: useGlide (src/components/useGlide.ts) measures the rows and plays it.
// Pinned to the bottom, a new row at the foot makes every row above it move
// up by its height, so the chat looks as if it slides up.
import type { Arrival } from "./arrival.ts";

/** Where a row is, in the scroller's content, in screen pixels. */
export interface Place {
  top: number;
  height: number;
  /** A reply bubble, or the working line the reply replaces. */
  kind?: "reply" | "waiting";
}

/** The rows on screen at one moment, and how far the chat was scrolled. */
export interface Snapshot<K> {
  rows: Map<K, Place>;
  scroll: number;
}

/** A row to play: it starts `from` pixels below its place (above when
 *  negative) and springs to 0. */
export interface Move<K> {
  key: K;
  from: number;
  /** A new row also takes over this neighbour's unfinished glides. */
  follow?: K;
}

/** What moves between two snapshots: how far each row's place on screen
 *  changed. A move adds to any glide under way on the row (they play
 *  composited), so a row keeps going without a jerk when the chat changes
 *  again mid-glide. `view` is the scroller's height: rows off screen before
 *  and after don't move, nor does a row that went further than a screen
 *  (unfolding earlier turns, a new thread). New rows go with the row below
 *  them, which stays put when something comes in above it, or else with the
 *  row above, so a row added at the foot of a chat pinned to the bottom
 *  slides up with the rest. Under Reduce motion nothing moves. */
export function glidePlan<K>(was: Snapshot<K> | null, now: Snapshot<K>, view: number, reduced: boolean, moving?: ReadonlySet<K>): Move<K>[] {
  if (reduced || !was) return [];
  const order = [...now.rows.keys()];
  const shift = new Map<K, number>();
  for (const key of order) {
    const old = was.rows.get(key);
    if (!old) continue;
    const from = old.top - was.scroll - (now.rows.get(key)!.top - now.scroll);
    shift.set(key, Math.abs(from) > view ? 0 : from);
  }
  const moves: Move<K>[] = [];
  order.forEach((key, i) => {
    const at = now.rows.get(key)!;
    const old = was.rows.get(key);
    let from = shift.get(key);
    let follow: K | undefined;
    if (from === undefined) {
      const neighbour = order.slice(i + 1).find((k) => shift.has(k)) ?? order.slice(0, i).reverse().find((k) => shift.has(k));
      if (neighbour === undefined) return;
      from = shift.get(neighbour)!;
      if (moving?.has(neighbour)) follow = neighbour;
    }
    const seen = (t: number, h: number) => t + h > 0 && t < view;
    if (!seen(at.top - now.scroll, at.height) && !(old && seen(old.top - was.scroll, old.height))) return;
    if (follow !== undefined) moves.push({ key, from, follow });
    else if (Math.abs(from) >= 0.5) moves.push({ key, from });
  });
  return moves;
}

/** Whether something above what you're reading came or changed size (earlier
 *  turns coming in, a picture in one loading): the first row in view isn't
 *  where it was down the thread. The view scrolls by as much, so nothing you
 *  see moves, and there's nothing to glide. */
export function changedAbove<K>(was: Snapshot<K> | null, now: Snapshot<K>): boolean {
  if (!was) return false;
  for (const [key, old] of was.rows) {
    if (old.top + old.height <= was.scroll) continue;
    const at = now.rows.get(key);
    return !!at && Math.abs(at.top - old.top) >= 0.5;
  }
  return false;
}

/** Start a new reply where the working line stood. The line can disappear
 *  a moment before the reply shows, when the turn ends before its log is
 *  read again. Under Reduce motion the reply just fades. */
export function landPlan<K>(
  dots: { top: number } | null,
  was: Snapshot<K> | null,
  now: Snapshot<K>,
  reduced: boolean,
): Move<K> | null {
  if (reduced || !was || !dots) return null;
  if ([...now.rows.values()].some((p) => p.kind === "waiting")) return null;
  const reply = [...now.rows].find(([k, p]) => p.kind === "reply" && !was.rows.has(k));
  if (!reply) return null;
  const [key, at] = reply;
  return { key, from: dots.top - (at.top - now.scroll) };
}

/** Whether the working line sits where the reply will go: the turn is
 *  under way past Getting ready, and the last thing said isn't a reply
 *  already (a word mid-turn is a bubble of its own). */
export function replyNext(a: Pick<Arrival, "phase">, entries: readonly { kind: string }[]): boolean {
  if (a.phase !== "thinking" && a.phase !== "working") return false;
  return entries[entries.length - 1]?.kind !== "claude";
}
