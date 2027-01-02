// The open board beside a chat (FluidSpace.tsx): where each thing lies on it.
// A thing gets a free spot once and keeps it. Nothing that arrives, updates
// or changes status moves another; only you do. Kept on this device, by
// workspace, and without the paths or addresses of what's on it.
import type { Work } from "./fluidWork";

export interface Point { x: number; y: number }
export interface Size { w: number; h: number }
export type Box = Point & Size;
export interface Spot extends Box { pin?: boolean }
/** The board's point in the middle of the view, and how close it is. */
export interface Camera extends Point { z: number }
export interface Board {
  at: Record<string, Spot>;
  /** Put away by you: it doesn't come back on its own. */
  away: string[];
  /** The newest turn of each thread that has been laid out. */
  seen: Record<string, number>;
  /** The view you chose; until then it's the first things laid out, fitted. */
  cam?: Camera;
  first?: string[];
  /** Two compared, the first of them first (comparison.ts). */
  pairs?: [string, string][];
}
export type Want = Size & { key: string };

export const NEAR = 1.4, FAR = 0.35;
const GAP = 34, MOST = 120;
export const empty = (): Board => ({ at: {}, away: [], seen: {} });
const between = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

export function readBoard(raw: string | null): Board {
  try {
    const b = JSON.parse(raw ?? "");
    const num = (...v: unknown[]) => v.every(Number.isFinite);
    const at = Object.fromEntries(Object.entries<Spot>(b.at).filter(([, s]) => s && num(s.x, s.y, s.w, s.h) && s.w > 0 && s.h > 0));
    const words = (v: unknown) => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
    const cam = b.cam && num(b.cam.x, b.cam.y, b.cam.z) ? { x: b.cam.x, y: b.cam.y, z: between(b.cam.z, FAR, NEAR) } : undefined;
    return { at, away: words(b.away), seen: Object.fromEntries(Object.entries<number>(b.seen ?? {}).filter(([, n]) => num(n))), cam, first: words(b.first),
      ...(Array.isArray(b.pairs) && { pairs: b.pairs.map(words).filter((p: string[]): p is [string, string] => p.length === 2) }) };
  } catch {
    return empty();
  }
}

const apart = (a: Box, b: Box, gap: number) => a.x >= b.x + b.w + gap || b.x >= a.x + a.w + gap || a.y >= b.y + b.h + gap || b.y >= a.y + a.h + gap;
const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/** The free spot nearest `near`, in `view` when there's one there. */
function freeSpot(taken: Box[], { w, h }: Size, near: Point, view?: Box, shape = 0.66): Box {
  const xs = [near.x - w / 2, ...taken.flatMap((b) => [b.x - GAP - w, b.x, b.x + b.w - w, b.x + b.w + GAP])];
  const ys = [near.y - h / 2, ...taken.flatMap((b) => [b.y - GAP - h, b.y, b.y + b.h - h, b.y + b.h + GAP])];
  if (view) {
    xs.push(view.x + GAP, view.x + view.w - w - GAP);
    ys.push(view.y + GAP, view.y + view.h - h - GAP);
  }
  // Spread the way the board is: across a wide one, down a narrow one.
  const far = (b: Box) => Math.hypot((b.x + w / 2 - near.x) * shape, b.y + h / 2 - near.y) + (view && !inside(b, view) ? 1e6 : 0);
  const spots = xs.flatMap((x) => ys.map((y) => ({ x, y, w, h }))).map((b) => ({ b, d: far(b) })).sort((a, b) => a.d - b.d);
  // Past the edge of everything there is always one.
  return spots.find(({ b }) => taken.every((t) => apart(b, t, GAP - 0.5)))!.b;
}

/** `board` with a spot for each of `wants` that has none. The same board when
 *  there's nothing to add, and never another thing's spot changed. */
export function settle(board: Board, wants: Want[], near: Point = { x: 0, y: 0 }, view?: Box, shape?: number): Board {
  const fresh = wants.filter((w, i) => !board.at[w.key] && wants.findIndex((o) => o.key === w.key) === i);
  if (!fresh.length) return board;
  const at = { ...board.at };
  for (const want of fresh) {
    const { x, y } = freeSpot(Object.values(at), want, near, view, shape);
    at[want.key] = { x: Math.round(x), y: Math.round(y), w: want.w, h: want.h };
  }
  // The longest there go first, if it ever comes to that.
  for (const key of Object.keys(at).slice(0, Math.max(0, Object.keys(at).length - MOST))) if (!at[key].pin) delete at[key];
  const keys = fresh.map((w) => w.key);
  return { ...board, at, away: board.away.filter((k) => !keys.includes(k)) };
}

export function place(board: Board, key: string, change: Partial<Spot>): Board {
  const was = board.at[key];
  return was ? { ...board, at: { ...board.at, [key]: { ...was, ...change } } } : board;
}

export function putAway(board: Board, key: string): Board {
  const { [key]: gone, ...at } = board.at;
  return gone ? { ...board, at, away: [...board.away.filter((k) => k !== key), key].slice(-MOST) } : board;
}

/** Everything `keys` names close together again, but for what you pinned. */
export function tidy(board: Board, keys: string[], shape?: number): Board {
  const free = keys.filter((k) => board.at[k] && !board.at[k].pin);
  const at = { ...board.at };
  for (const k of free) delete at[k];
  const others = Object.fromEntries(Object.entries(at).filter(([k]) => keys.includes(k)));
  const laid = settle({ ...board, at: others }, free.map((key) => ({ key, w: board.at[key].w, h: board.at[key].h })), undefined, undefined, shape);
  return { ...board, at: { ...at, ...laid.at } };
}

/** The view that has all of `boxes`: a few things are drawn large. */
export function fit(boxes: Box[], { w, h }: Size): Camera {
  if (!boxes.length || !w || !h) return { x: 0, y: 0, z: 1 };
  const left = Math.min(...boxes.map((b) => b.x)), right = Math.max(...boxes.map((b) => b.x + b.w));
  const top = Math.min(...boxes.map((b) => b.y)), bottom = Math.max(...boxes.map((b) => b.y + b.h));
  const z = between(Math.min((w - 56) / (right - left), (h - 72) / (bottom - top)), FAR, 1.3);
  return { x: (left + right) / 2, y: (top + bottom) / 2, z };
}
/** The view a board opens with: all of it, unless that's too small to read.
 *  Then it's the middle of it, where the first things were put. */
export function opening(boxes: Box[], size: Size): Camera {
  const all = fit(boxes, size);
  return all.z >= 0.68 ? all : { x: 0, y: 0, z: 0.8 };
}
/** How much further apart things may lie down than across (freeSpot). */
export const shapeOf = ({ w, h }: Size) => (w && h ? between(h / w, 0.5, 2.4) : 0.66);
export const viewOf = (cam: Camera, { w, h }: Size): Box => ({ x: cam.x - w / 2 / cam.z, y: cam.y - h / 2 / cam.z, w: w / cam.z, h: h / cam.z });

/** Closer or further, with the point `by` from the middle of the view held still. */
export function zoom(cam: Camera, times: number, by: Point = { x: 0, y: 0 }): Camera {
  const z = between(cam.z * times, FAR, NEAR);
  return { x: cam.x + by.x / cam.z - by.x / z, y: cam.y + by.y / cam.z - by.y / z, z };
}

export type Edge = "left" | "right" | "top" | "bottom";
/** A marker can ask for the whole item (as much as fits). For reading a
 *  visible item, focus and comparison previews, a third still suffices. */
export function edgeOf(box: Box, view: Box, coverage: "part" | "whole" = "part"): Edge | null {
  const x = Math.min(box.x + box.w, view.x + view.w) - Math.max(box.x, view.x);
  const y = Math.min(box.y + box.h, view.y + view.h) - Math.max(box.y, view.y);
  // Ignore rounding at the edge and don't point at a side that's fully in view.
  const cutX = coverage === "whole" ? x < Math.min(box.w, view.w) - 0.5 : x <= box.w / 3;
  const cutY = coverage === "whole" ? y < Math.min(box.h, view.h) - 0.5 : y <= box.h / 3;
  if (!cutX && !cutY) return null;
  const dx = (box.x + box.w / 2 - view.x - view.w / 2) / view.w, dy = (box.y + box.h / 2 - view.y - view.h / 2) / view.h;
  return cutX && (!cutY || Math.abs(dx) >= Math.abs(dy)) ? (dx < 0 ? "left" : "right") : dy < 0 ? "top" : "bottom";
}

const short = (text: string) => Array.from(text).reduce((n, ch) => (n * 33 + ch.charCodeAt(0)) >>> 0, 5381).toString(36);
export const siteKey = (url: string) => "site/" + short(url);
export const keptKey = (id: string) => "kept/" + short(id);
export const threadKey = (id: string) => "thread/" + id;

/** What `w` may be on the board as, its own name first: a newer list takes
 *  the spot of the one it replaces, and a thread has one plan and one set of
 *  changed files, whichever turn they're from. */
export function keysOf(w: Work, uid: string): string[] {
  if (w.kind === "site" && w.url) return [siteKey(w.url)];
  if (w.kind === "changes") return [uid + "/changes"];
  return [w.id, ...(w.replaces ?? [])].map((id) => uid + "/" + id);
}
export const keyOn = (board: Board, w: Work, uid: string) => keysOf(w, uid).find((k) => board.at[k]);

const FEW: Partial<Record<Work["kind"], number>> = { plan: 1, block: 3, picture: 3, movie: 1, site: 2, changes: 1 };
/** What a thread puts on the board: of the turns not laid out yet, the
 *  newest few of each kind. Its replies stay in the chat. While it works, the
 *  turn being written waits: half a list or an address isn't one yet. */
export function arriving(board: Board, works: Work[], uid: string, last: number, working: boolean) {
  const seen = board.seen[uid] ?? -1;
  const count: Partial<Record<Work["kind"], number>> = {};
  const picks = works.filter((w) => {
    if (!w.source || w.source.n <= seen || (working && w.source.n === last && w.kind !== "plan")) return false;
    if (keysOf(w, uid).some((k) => board.at[k] || board.away.includes(k))) return false;
    count[w.kind] = (count[w.kind] ?? 0) + 1;
    return count[w.kind]! <= (FEW[w.kind] ?? 0);
  });
  return { picks, seen: Math.max(seen, working ? last - 1 : last) };
}

/** Whether `text` speaks of something called `name`. */
export function speaksOf(text: string, name: string) {
  const plain = (s: string) => " " + s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
  const n = plain(name);
  return n.length > 5 && plain(text).includes(n);
}
