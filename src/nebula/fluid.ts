// The same desk at different window sizes. Store only fractions, scoped to
// the project or workspace. A resize never overwrites a user's placement.
import type { Agent } from "./types";
import { needsYou } from "./inboxFeed.ts";

export type Point = { x: number; y: number };
/** `drop` says which drop left it there: the board's size, how many were on
 *  that screenful, when, and what was dropped. */
export type Positions = Record<string, Point & { drop?: string }>;
export const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** How far past an edge what you're holding goes, `over` px beyond it: less and
 *  less, so it's plainly at the edge and still in your hand. */
export const give = (over: number, most = 28) => Math.sign(over) * most * (1 - 1 / (Math.abs(over) / (most * 2) + 1));

export function readPositions(raw: string | null): Positions {
  try {
    return Object.fromEntries(Object.entries<Point>(JSON.parse(raw ?? "{}")).filter(([, value]) => {
      const p = value as Point;
      return p && Number.isFinite(p.x) && Number.isFinite(p.y) && clamp(p.x) === p.x && clamp(p.y) === p.y;
    }));
  } catch {
    return {};
  }
}

export const rank = (a: Agent) => needsYou(a) === "waiting" ? 0 : a.status === "running" ? 1 : needsYou(a) === "unread" ? 2 : 3;
export const firstUp = (a: Agent, b: Agent) => rank(a) - rank(b) || b.status_changed_at - a.status_changed_at || a.id.localeCompare(b.id);

export function geometry(width: number, height: number) {
  const count = width >= 600 && height >= 304 ? 5 : width >= 420 && height >= 304 ? 4 : width >= 304 ? 2 : 1;
  const w = Math.min(222, Math.floor(width / (count === 5 ? 3.25 : count === 1 ? 1 : 2.1)));
  const h = Math.min(202, Math.floor(height / (count > 2 ? 2.15 : 1)));
  return { w, h, width, height, count };
}

const center = { x: .5, y: .5 };
const corners = [{ x: .035, y: .04 }, { x: .96, y: .96 }, { x: .98, y: .02 }, { x: .01, y: .99 }];
/** How much of a card's width and height the others have to leave it: all of
 *  it, then less when the board has no room, as its edges are mostly blank. */
const ROOM = [1, .9, .8, .7, .6, .5, .4];
const board = (g: ReturnType<typeof geometry>, keys: string[]) => `${g.width}x${g.height}/${keys.length}/`;
export function arrange(g: ReturnType<typeof geometry>, keys: string[], saved: Positions, moved?: string): Point[] {
  const { w, h, width, height } = g;
  const slots = keys.length === 1 ? [center] : keys.length === 2 ? [{ x: .03, y: .32 }, { x: .97, y: .69 }]
    : g.count === 5 ? [center, ...corners] : corners;
  const px = ({ x, y }: Point) => ({ x: x * (width - w), y: y * (height - h) });
  const points = keys.map((key, i) => px(saved[key] ?? slots[i]));
  const priority = (key: string) => key === moved ? 0 : saved[key] ? 1 : 2;
  const order = keys.map((_, i) => i).sort((i, j) => priority(keys[i]) - priority(keys[j]));
  const clear = (p: Point, q: Point, room: number) => Math.abs(q.x - p.x) >= w * room - .5 || Math.abs(q.y - p.y) >= h * room - .5;
  // Just as a drop left them, laps and all, while it's the same threads on a
  // board of the same size. Any other board has them apart again.
  const drop = saved[keys[0]]?.drop;
  if (!moved && drop?.startsWith(board(g, keys)) && keys.every((key) => saved[key]?.drop === drop)) return points;
  const settle = (room: number) => {
    const placed: Point[] = [];
    const out = [...points];
    for (const i of order) {
      const p = points[i];
      const free = (q: Point) => placed.every((o) => clear(o, q, room));
      if (!free(p)) {
        const distance = (q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
        // The nearest open edge.
        const xs = [p.x, 0, width - w, ...placed.flatMap((q) => [q.x - w * room, q.x + w * room])];
        const ys = [p.y, 0, height - h, ...placed.flatMap((q) => [q.y - h * room, q.y + h * room])];
        const best = xs.flatMap((x) => ys.map((y) => ({ x, y })))
          .filter((q) => q.x >= 0 && q.x <= width - w && q.y >= 0 && q.y <= height - h && free(q))
          .sort((a, b) => distance(a) - distance(b))[0];
        if (!best) return;
        out[i] = best;
      }
      placed.push(out[i]);
    }
    return out;
  };
  for (const room of ROOM) {
    const out = settle(room);
    if (out) return out;
  }
  // No room at all (a five-object layout on a much smaller screen): the safe
  // composition, but for the one you just let go of.
  return keys.map((key, i) => key === moved ? points[i] : px(slots[i]));
}

/** The places to keep once `id` is let go at `at`, on a screenful of `keys`. */
export function dropped(g: ReturnType<typeof geometry>, keys: string[], saved: Positions, id: string, at: Point): Positions {
  const drop = board(g, keys) + Date.now().toString(36) + "/" + id;
  const share = (p: Point) => ({
    x: clamp(p.x / Math.max(1, g.width - g.w)), y: clamp(p.y / Math.max(1, g.height - g.h)), drop,
  });
  const next = { ...saved, [id]: share(at) };
  arrange(g, keys, next, id).forEach((p, i) => { next[keys[i]] = share(p); });
  return next;
}
