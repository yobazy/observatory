// Your message becoming its bubble (S111): the reply box's frame at the
// moment you tap Send, kept for the bubble that message becomes, which
// starts there and springs to its own place. Taken once, and only soon after.
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

const kept = new Map<string, { frame: Frame; at: number }>();

/** How long a frame waits for its bubble to show. */
const FOR_MS = 1_500;

/** The reply box was at `frame` when message `id` left it. */
export function keepFrom(id: string, frame: Frame, now = Date.now()) {
  for (const [k, v] of kept) if (now - v.at > FOR_MS) kept.delete(k);
  kept.set(id, { frame, at: now });
}

/** Where message `id`'s bubble starts, once: the box's frame, if it left it just now. */
export function takeFrom(id: string, now = Date.now()): Frame | null {
  const k = kept.get(id);
  kept.delete(id);
  return k && now - k.at <= FOR_MS ? k.frame : null;
}

/** A node's frame on screen, where the platform can say synchronously. */
export function frameOf(node: unknown): Frame | null {
  const n = node as { getBoundingClientRect?(): { x?: number; left?: number; y?: number; top?: number; width: number; height: number } } | null;
  if (!n || typeof n.getBoundingClientRect !== "function") return null;
  const r = n.getBoundingClientRect();
  return { x: r.x ?? r.left ?? 0, y: r.y ?? r.top ?? 0, width: r.width, height: r.height };
}
