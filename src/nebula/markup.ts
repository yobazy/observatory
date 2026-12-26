// Marking up a screenshot for an agent (Markup.tsx): the shapes, how they're
// drawn, the size the finished picture is kept to, and the prompt that sends
// it. The size budget follows Orca's markup-screenshot-compose.ts (MIT,
// Lovecast Inc.; see THIRD_PARTY_NOTICES.md): one uniform scale, so strokes
// stay on what they point at.

import { toPoints } from "./appSize.ts";
import { appZoom } from "./appZoom.ts";
import { WINDOW_LABEL } from "./ownThread.ts";

export type Tool = "arrow" | "box" | "pen" | "text";

export interface Pt {
  x: number;
  y: number;
}

/** A mark, in the picture's own pixels. */
export type Shape =
  | { kind: "arrow"; color: string; from: Pt; to: Pt }
  | { kind: "box"; color: string; from: Pt; to: Pt }
  | { kind: "pen"; color: string; points: Pt[] }
  | { kind: "text"; color: string; at: Pt; text: string };

/** The marks' colours: the app's coral first, then two that read on most pages. */
export const COLORS = ["#f0603c", "#f2b84b", "#3d7bf2"] as const;

/** At most this many pixels in the picture sent: past it, it's scaled down. */
export const MAX_PIXELS = 4_000_000;

/** One scale for the whole picture that keeps it within `maxPixels`, never
 *  above its own size. */
export function fitScale(width: number, height: number, maxPixels = MAX_PIXELS): number {
  const area = width * height;
  if (!(area > 0)) return 1;
  return Math.min(1, Math.sqrt(maxPixels / area));
}

/** A box from two corners, whichever way it was dragged. */
export function boxOf(a: Pt, b: Pt): { x: number; y: number; w: number; h: number } {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** The two back corners of an arrow's head at `to`, `size` long. */
export function arrowHead(from: Pt, to: Pt, size: number): [Pt, Pt] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = Math.PI / 7;
  return [
    { x: to.x - size * Math.cos(angle - spread), y: to.y - size * Math.sin(angle - spread) },
    { x: to.x - size * Math.cos(angle + spread), y: to.y - size * Math.sin(angle + spread) },
  ];
}

/** Whether a drag made something: a click without moving draws nothing. */
export function isMark(s: Shape): boolean {
  if (s.kind === "pen") return s.points.length > 1;
  if (s.kind === "text") return !!s.text.trim();
  return Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y) > 4;
}

/** Draw `shapes` on `ctx`, at `scale` (1 is the picture's own pixels). Line
 *  widths follow the picture's size, so marks read the same on a phone shot
 *  and a wide one. */
export function drawShapes(ctx: CanvasRenderingContext2D, shapes: Shape[], scale: number, base: number) {
  const w = Math.max(2, base / 360) * scale;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of shapes) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = w;
    // A dark halo keeps a mark readable on a light page and a dark one.
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = w * 1.2;
    const p = (q: Pt) => ({ x: q.x * scale, y: q.y * scale });
    if (s.kind === "box") {
      const b = boxOf(p(s.from), p(s.to));
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, w * 1.5);
      ctx.stroke();
    } else if (s.kind === "arrow") {
      const from = p(s.from);
      const to = p(s.to);
      const [l, r] = arrowHead(from, to, w * 5);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(l.x, l.y);
      ctx.lineTo(r.x, r.y);
      ctx.closePath();
      ctx.fill();
    } else if (s.kind === "pen") {
      ctx.beginPath();
      s.points.forEach((q, i) => {
        const at = p(q);
        if (i === 0) ctx.moveTo(at.x, at.y);
        else ctx.lineTo(at.x, at.y);
      });
      ctx.stroke();
    } else {
      const at = p(s.at);
      const size = w * 8;
      ctx.font = `600 ${size}px -apple-system, system-ui, sans-serif`;
      ctx.textBaseline = "top";
      // A plate under the words, so they read over anything.
      const width = ctx.measureText(s.text).width;
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(18, 23, 38, 0.82)";
      ctx.beginPath();
      ctx.roundRect(at.x - size * 0.3, at.y - size * 0.2, width + size * 0.6, size * 1.4, size * 0.3);
      ctx.fill();
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, at.x, at.y);
    }
  }
  ctx.restore();
}

/** The prompt that hands a marked-up picture to an agent. */
export function markupPrompt(what: string, path: string, marks: number, notes: string): string {
  const head = marks
    ? `Here's a screenshot of ${what}, marked up to show what to change: ${path}`
    : `Here's a screenshot of ${what}: ${path}`;
  const said = notes.trim();
  return said ? `${head}\n\n${said}` : `${head}\n\nPlease look at it and make the changes it points to.`;
}

/** What to take a picture of (snapshot.rs): a browser tab's page, by its
 *  webview's label, or an element of the window it's in, a thread's own or
 *  the main one. */
export function pictureOf(target: string | Pick<HTMLElement, "getBoundingClientRect">) {
  if (typeof target === "string") return { label: target, rect: null };
  const r = target.getBoundingClientRect();
  return { label: WINDOW_LABEL, rect: toPoints({ x: r.left, y: r.top, w: r.width, h: r.height }, appZoom()) };
}
