// The same desk at different window sizes. Store only fractions, scoped to
// the project or workspace. A resize never overwrites a user's placement.
import type { Agent } from "./types";
import { needsYou } from "./inboxFeed.ts";

export type Point = { x: number; y: number };
export type Positions = Record<string, Point>;
export const clamp = (v: number) => Math.max(0, Math.min(1, v));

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
export function arrange(g: ReturnType<typeof geometry>, keys: string[], saved: Positions, moved?: string): Point[] {
  const { w, h, width, height } = g;
  const slots = keys.length === 1 ? [center] : keys.length === 2 ? [{ x: .03, y: .32 }, { x: .97, y: .69 }]
    : g.count === 5 ? [center, ...corners] : corners;
  const px = ({ x, y }: Point) => ({ x: x * (width - w), y: y * (height - h) });
  const points = keys.map((key, i) => px(saved[key] ?? slots[i]));
  const priority = (key: string) => key === moved ? 0 : saved[key] ? 1 : 2;
  const order = keys.map((_, i) => i).sort((i, j) => priority(keys[i]) - priority(keys[j]));
  const placed: Point[] = [];
  const free = (p: Point) => placed.every((q) => Math.abs(q.x - p.x) >= w || Math.abs(q.y - p.y) >= h);
  for (const i of order) {
    const p = points[i];
    if (!free(p)) {
      const distance = (q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
      // Try the nearest open edge, then restore the safe composition if
      // there's no space (e.g. a five-object layout on a smaller screen).
      const xs = [p.x, 0, width - w, ...placed.flatMap((q) => [q.x - w, q.x + w])];
      const ys = [p.y, 0, height - h, ...placed.flatMap((q) => [q.y - h, q.y + h])];
      const best = xs.flatMap((x) => ys.map((y) => ({ x, y })))
        .filter((q) => q.x >= 0 && q.x <= width - w && q.y >= 0 && q.y <= height - h && free(q))
        .sort((a, b) => distance(a) - distance(b))[0];
      if (!best) return keys.map((_, j) => px(slots[j]));
      points[i] = best;
    }
    placed.push(points[i]);
  }
  return points;
}
