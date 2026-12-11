// The main pane as cards side by side: an arrangement is a tree of splits
// whose leaves are cards, each showing one view (Read, Terminal, Browser,
// Preview, Files, or a picker while it's empty), up to four. Here, the
// tree's rules: splitting, closing, resizing, moving focus by direction,
// where each card lies, and reading a saved one back. No app imports, so
// tests can reach it (splitsStore.ts keeps them per worktree).

export type CardView = "read" | "terminal" | "browser" | "preview" | "files" | "empty";

export const CARD_VIEWS: CardView[] = ["read", "terminal", "browser", "preview", "files", "empty"];

export const VIEW_LABEL: Record<CardView, string> = {
  read: "Read",
  terminal: "Terminal",
  browser: "Browser",
  preview: "Preview",
  files: "Files",
  empty: "New card",
};

export interface Card {
  id: string;
  view: CardView;
  /** Another thread's agent id; absent, the card follows the open thread. */
  thread?: string;
}

export type Split = { dir: "row" | "col"; ratio: number; a: Node; b: Node };
export type Node = { card: Card } | Split;

export interface Arrangement {
  root: Node;
  /** The focused card's id. */
  focus: string;
}

export type Edge = "left" | "right" | "top" | "bottom";
export type Dir = "left" | "right" | "up" | "down";

export const MAX_CARDS = 4;
/** No side of a split gets less than this share of it. */
export const MIN_RATIO = 0.15;

const isCard = (n: Node): n is { card: Card } => "card" in n;

let made = 0;
/** A card id, unique enough within one arrangement and across a reload. */
export const newCardId = () => `c${Date.now().toString(36)}${(made++).toString(36)}`;

/** One card filling the pane: what a worktree starts with. */
export function single(view: CardView, id = newCardId()): Arrangement {
  return { root: { card: { id, view } }, focus: id };
}

/** Every card, left to right and top to bottom as the tree has them. */
export function cardsOf(node: Node): Card[] {
  return isCard(node) ? [node.card] : [...cardsOf(node.a), ...cardsOf(node.b)];
}

export function cardById(arr: Arrangement, id: string): Card | undefined {
  return cardsOf(arr.root).find((c) => c.id === id);
}

/** The focused card; the first one when the focus is stale. */
export function focusedCard(arr: Arrangement): Card {
  return cardById(arr, arr.focus) ?? cardsOf(arr.root)[0];
}

function mapCards(node: Node, fn: (c: Card) => Node): Node {
  if (isCard(node)) return fn(node.card);
  return { ...node, a: mapCards(node.a, fn), b: mapCards(node.b, fn) };
}

/** Split card `id` at `edge`, the new card taking that side, half each.
 *  Unchanged at four cards or for an unknown id. Focus goes to the new card. */
export function splitCard(arr: Arrangement, id: string, edge: Edge, card: Card): Arrangement {
  if (cardsOf(arr.root).length >= MAX_CARDS || !cardById(arr, id)) return arr;
  const dir = edge === "left" || edge === "right" ? "row" : "col";
  const first = edge === "left" || edge === "top";
  const root = mapCards(arr.root, (c) =>
    c.id !== id ? { card: c } : { dir, ratio: 0.5, a: first ? { card } : { card: c }, b: first ? { card: c } : { card } },
  );
  return { root, focus: card.id };
}

/** The first card in a subtree on the side nearest `from`. */
function nearestIn(node: Node, side: "a" | "b"): Card {
  if (isCard(node)) return node.card;
  return nearestIn(side === "a" ? node.a : node.b, side);
}

/** Close card `id`: its sibling takes its space and, if it had focus, the
 *  focus. The last card can't close. */
export function closeCard(arr: Arrangement, id: string): Arrangement {
  if (isCard(arr.root) || !cardById(arr, id)) return arr;
  let heir: Card | undefined;
  const drop = (node: Node): Node => {
    if (isCard(node)) return node;
    if (isCard(node.a) && node.a.card.id === id) {
      heir = nearestIn(node.b, "a");
      return node.b;
    }
    if (isCard(node.b) && node.b.card.id === id) {
      heir = nearestIn(node.a, "b");
      return node.a;
    }
    return { ...node, a: drop(node.a), b: drop(node.b) };
  };
  const root = drop(arr.root);
  return { root, focus: arr.focus === id && heir ? heir.id : arr.focus };
}

/** Change what card `id` shows. */
export function setCard(arr: Arrangement, id: string, patch: Partial<Omit<Card, "id">>): Arrangement {
  return {
    ...arr,
    root: mapCards(arr.root, (c) => {
      if (c.id !== id) return { card: c };
      const next: Card = { ...c, ...patch };
      if (!next.thread) delete next.thread;
      return { card: next };
    }),
  };
}

export const focusCard = (arr: Arrangement, id: string): Arrangement => (cardById(arr, id) ? { ...arr, focus: id } : arr);

/** A split's path from the root: "" is the root, then "a"/"b" per step. */
export type SplitPath = string;

export const clampRatio = (r: number) => Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, r));

/** Set the split at `path` to `ratio` (clamped). */
export function resizeSplit(arr: Arrangement, path: SplitPath, ratio: number): Arrangement {
  const go = (node: Node, rest: string): Node => {
    if (isCard(node)) return node;
    if (!rest) return { ...node, ratio: clampRatio(ratio) };
    return rest[0] === "a" ? { ...node, a: go(node.a, rest.slice(1)) } : { ...node, b: go(node.b, rest.slice(1)) };
  };
  return { ...arr, root: go(arr.root, path) };
}

// ---- where things lie ----

/** A length as a share of the canvas plus pixels: `f * size + p`. */
export interface Len {
  f: number;
  p: number;
}
export interface Box {
  x: Len;
  y: Len;
  w: Len;
  h: Len;
}
export interface Gutter {
  path: SplitPath;
  dir: "row" | "col";
  /** The split's own box, for turning a drag into a ratio. */
  span: Box;
  /** The strip between its two sides. */
  box: Box;
}

const len = (f: number, p: number): Len => ({ f, p });
const add = (a: Len, b: Len): Len => len(a.f + b.f, a.p + b.p);
const scale = (a: Len, k: number): Len => len(a.f * k, a.p * k);
const plus = (a: Len, p: number): Len => len(a.f, a.p + p);

/** Where each card and each gutter lies on a canvas, as shares of its size
 *  plus pixels, so CSS calc() places them without measuring: `pad` inside
 *  the canvas's edge and `gap` between cards. */
export function layout(root: Node, gap: number, pad: number): { cards: { card: Card; box: Box }[]; gutters: Gutter[] } {
  const cards: { card: Card; box: Box }[] = [];
  const gutters: Gutter[] = [];
  const walk = (node: Node, box: Box, path: string) => {
    if (isCard(node)) return void cards.push({ card: node.card, box });
    const r = node.ratio;
    if (node.dir === "row") {
      const aw = plus(scale(box.w, r), -gap / 2);
      const bx = add(box.x, plus(scale(box.w, r), gap / 2));
      const bw = plus(scale(box.w, 1 - r), -gap / 2);
      walk(node.a, { ...box, w: aw }, `${path}a`);
      walk(node.b, { ...box, x: bx, w: bw }, `${path}b`);
      gutters.push({ path, dir: "row", span: box, box: { x: add(box.x, aw), y: box.y, w: len(0, gap), h: box.h } });
    } else {
      const ah = plus(scale(box.h, r), -gap / 2);
      const by = add(box.y, plus(scale(box.h, r), gap / 2));
      const bh = plus(scale(box.h, 1 - r), -gap / 2);
      walk(node.a, { ...box, h: ah }, `${path}a`);
      walk(node.b, { ...box, y: by, h: bh }, `${path}b`);
      gutters.push({ path, dir: "col", span: box, box: { x: box.x, y: add(box.y, ah), w: box.w, h: len(0, gap) } });
    }
  };
  walk(root, { x: len(0, pad), y: len(0, pad), w: len(1, -2 * pad), h: len(1, -2 * pad) }, "");
  return { cards, gutters };
}

/** A box in pixels on a canvas `w` by `h`. */
export const px = (b: Box, w: number, h: number) => ({
  x: b.x.f * w + b.x.p,
  y: b.y.f * h + b.y.p,
  w: b.w.f * w + b.w.p,
  h: b.h.f * h + b.h.p,
});

/** The card next to `id` in direction `dir`: of those lying wholly that way
 *  and overlapping it across, the nearest, then the one overlapping most. */
export function neighbour(arr: Arrangement, id: string, dir: Dir): string | null {
  const boxes = layout(arr.root, 0, 0).cards.map(({ card, box }) => ({ id: card.id, r: px(box, 1000, 1000) }));
  const from = boxes.find((b) => b.id === id)?.r;
  if (!from) return null;
  const eps = 0.5;
  let best: { id: string; dist: number; overlap: number } | null = null;
  for (const { id: other, r } of boxes) {
    if (other === id) continue;
    const across =
      dir === "left" || dir === "right"
        ? Math.min(from.y + from.h, r.y + r.h) - Math.max(from.y, r.y)
        : Math.min(from.x + from.w, r.x + r.w) - Math.max(from.x, r.x);
    if (across <= eps) continue;
    const dist =
      dir === "left" ? from.x - (r.x + r.w) : dir === "right" ? r.x - (from.x + from.w) : dir === "up" ? from.y - (r.y + r.h) : r.y - (from.y + from.h);
    if (dist < -eps) continue;
    if (!best || dist < best.dist - eps || (Math.abs(dist - best.dist) <= eps && across > best.overlap)) best = { id: other, dist, overlap: across };
  }
  return best?.id ?? null;
}

/** Which edge of a card a point `(x, y)` inside it (0–1 each way) is
 *  nearest, or "center" in its middle: where a dragged view would land. */
export function dropZone(x: number, y: number): Edge | "center" {
  const d = { left: x, right: 1 - x, top: y, bottom: 1 - y };
  const [edge, dist] = (Object.entries(d) as [Edge, number][]).sort((p, q) => p[1] - q[1])[0];
  return dist < 0.3 ? edge : "center";
}

/** Up to four cards of other threads' terminals in a square: one fills it,
 *  two side by side, three with the first tall on the left, four 2 by 2. */
export function gridOf(threads: string[], ids: string[] = threads.map((t) => `grid:${t}`)): Arrangement | null {
  const cards: Node[] = threads.slice(0, MAX_CARDS).map((t, i) => ({ card: { id: ids[i], view: "terminal", thread: t } }));
  if (!cards.length) return null;
  const row = (a: Node, b: Node): Node => ({ dir: "row", ratio: 0.5, a, b });
  const col = (a: Node, b: Node): Node => ({ dir: "col", ratio: 0.5, a, b });
  const [a, b, c, d] = cards;
  const root = cards.length === 1 ? a : cards.length === 2 ? row(a, b) : cards.length === 3 ? row(a, col(b, c)) : row(col(a, c), col(b, d));
  return { root, focus: ids[0] };
}

// ---- reading one back ----

function parseNode(raw: unknown, seen: Set<string>, depth: number): Node | null {
  if (!raw || typeof raw !== "object" || depth > 6) return null;
  const r = raw as Record<string, unknown>;
  if (r.card && typeof r.card === "object") {
    const c = r.card as Record<string, unknown>;
    if (typeof c.id !== "string" || !c.id || seen.has(c.id) || !CARD_VIEWS.includes(c.view as CardView)) return null;
    seen.add(c.id);
    const card: Card = { id: c.id, view: c.view as CardView };
    if (typeof c.thread === "string" && c.thread) card.thread = c.thread;
    return { card };
  }
  if ((r.dir !== "row" && r.dir !== "col") || typeof r.ratio !== "number" || !Number.isFinite(r.ratio)) return null;
  const a = parseNode(r.a, seen, depth + 1);
  const b = parseNode(r.b, seen, depth + 1);
  if (!a || !b) return null;
  return { dir: r.dir, ratio: clampRatio(r.ratio), a, b };
}

/** A saved arrangement, or null when it's garbled or holds more than four
 *  cards. A focus naming no card falls back to the first. */
export function parseArrangement(raw: unknown): Arrangement | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const root = parseNode(r.root, new Set(), 0);
  if (!root) return null;
  const cards = cardsOf(root);
  if (cards.length > MAX_CARDS) return null;
  const focus = typeof r.focus === "string" && cards.some((c) => c.id === r.focus) ? r.focus : cards[0].id;
  return { root, focus };
}

/** Each worktree's saved arrangement, garbled ones dropped. */
export function parseLayouts(text: string | null): Record<string, Arrangement> {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, Arrangement> = {};
  for (const [wt, a] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = parseArrangement(a);
    if (parsed) out[wt] = parsed;
  }
  return out;
}

/** What to show on opening a thread in worktree `wt`: its saved
 *  arrangement, else one card on `fallback`. Cards of threads that are gone
 *  go back to following the open thread. */
export function arrangementFor(saved: Record<string, Arrangement>, wt: string, fallback: CardView, alive: (thread: string) => boolean): Arrangement {
  const a = saved[wt];
  if (!a) return single(fallback, `${wt}:main`);
  let out = a;
  for (const c of cardsOf(a.root)) if (c.thread && !alive(c.thread)) out = setCard(out, c.id, { thread: undefined });
  return out;
}
