// The map's motion (MapView, MapOrbit.tsx): threads circle their lead
// slowly, the whole ring turning together, so the tree lines and a thread's
// children keep their shape. Near the pointer a ring slows down, so a star is
// easy to aim at, and with the pointer on a star (or one held in a drag) the
// whole map eases to a stop and a card says what the star is. The component
// turns the angles into offsets on the laid-out places; the places
// themselves, the leads and the drops don't move. Plain data, so its tests
// run under plain Node.
import { framePace } from "./plate.ts";
import { MAP, type Cluster, type Positions, type Star, type StarState } from "./map.ts";

export const ORBIT = {
  /** How fast a thread on a ring travels, map pixels a second. */
  pace: 7,
  /** Within this many screen pixels of the pointer a ring slows. */
  near: 140,
  /** The slowest a ring goes with the pointer right on one of its stars. */
  floor: 0.12,
  /** Seconds a change of speed takes to mostly happen. */
  ease: 0.35,
} as const;

/** How fast a ring turns, 0 to 1, with the pointer `dist` screen pixels from
 *  its nearest star (null: the pointer isn't over the map): full speed out
 *  past `near`, easing down to `floor` on top of it. */
export function nearSlow(dist: number | null, near: number = ORBIT.near, floor: number = ORBIT.floor): number {
  if (dist === null || !Number.isFinite(dist) || dist >= near) return 1;
  const t = Math.max(0, dist) / near;
  return floor + (1 - floor) * t * t * (3 - 2 * t);
}

/** The speed a ring heads for: none while a star is hovered or held, else
 *  nearSlow() of the pointer's distance to its nearest star. `points` and
 *  `pointer` are map pixels; `k` is the zoom, since the radius is on screen. */
export function spinTarget(points: readonly { x: number; y: number }[], pointer: { x: number; y: number } | null, k: number, held: boolean): number {
  if (held) return 0;
  if (!pointer || !points.length) return 1;
  let d = Infinity;
  for (const p of points) d = Math.min(d, Math.hypot(p.x - pointer.x, p.y - pointer.y));
  return nearSlow(d * k);
}

/** `cur` moved toward `target` over `dt` seconds, the gap shrinking by
 *  about two thirds every `tau` seconds; it lands once it's close. */
export function easeToward(cur: number, target: number, dt: number, tau: number = ORBIT.ease): number {
  if (dt <= 0) return cur;
  const next = cur + (target - cur) * (1 - Math.exp(-dt / tau));
  return Math.abs(next - target) < 0.002 ? target : next;
}

/** A ring's turn so far (radians) and its speed (0 to 1). */
export interface Spin {
  angle: number;
  speed: number;
}

/** One step of a ring: its speed eases toward `target`, its angle moves on
 *  at `omega` radians a second times that speed. */
export function stepSpin(s: Spin, target: number, dt: number, omega: number): Spin {
  const speed = easeToward(s.speed, target, dt);
  return { angle: (s.angle + omega * ((s.speed + speed) / 2) * Math.max(0, dt)) % (2 * Math.PI), speed };
}

/** How many frames a second the orbit wants, paced as the plates are
 *  (plate.ts framePace()): quick while a ring changes speed, slow while
 *  they all turn steadily, and none once they've all stopped, or when the
 *  map shouldn't move at all (`still`: out of focus, or less motion asked). */
export function orbitPace(spins: readonly { speed: number; target: number }[], still: boolean): number {
  return framePace({
    shown: !still && spins.length > 0,
    alive: spins.some((s) => s.speed > 0 || s.target > 0),
    settling: spins.some((s) => s.speed !== s.target),
  });
}

/** A ring that turns: the lead it turns around and the threads on it. */
export interface Orbit {
  lead: string;
  cx: number;
  cy: number;
  /** Radians a second at full speed. */
  omega: number;
  ids: string[];
}

/** The rings that turn. A thread you've dragged somewhere stays there, and
 *  so does every thread of a lead you've dragged away from them. */
export function orbits(stars: readonly Star[], clusters: readonly Cluster[], saved: Readonly<Positions>): Orbit[] {
  const byId = new Map(stars.map((s) => [s.id, s]));
  const out: Orbit[] = [];
  for (const c of clusters) {
    const lead = byId.get(c.lead);
    if (!lead || saved[c.lead]) continue;
    const ids = stars.filter((s) => s.kind === "thread" && s.project === c.project && !saved[s.id]).map((s) => s.id);
    if (ids.length) out.push({ lead: c.lead, cx: lead.x, cy: lead.y, omega: ORBIT.pace / Math.max(MAP.ring, c.r), ids });
  }
  return out;
}

/** How far a point moves when turned `angle` radians about (cx, cy). */
export function orbitOffset(x: number, y: number, cx: number, cy: number, angle: number): { dx: number; dy: number } {
  const dx = x - cx;
  const dy = y - cy;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { dx: dx * c - dy * s - dx, dy: dx * s + dy * c - dy };
}

/** Every turning star's offset from its laid-out place, its ring turned by
 *  `angleOf(lead)`. Stars not on a ring aren't in it. */
export function orbitShifts(
  rings: readonly Orbit[],
  at: ReadonlyMap<string, { x: number; y: number }>,
  angleOf: (lead: string) => number,
): Map<string, { dx: number; dy: number }> {
  const out = new Map<string, { dx: number; dy: number }>();
  for (const r of rings) {
    const a = angleOf(r.lead);
    for (const id of r.ids) {
      const p = at.get(id);
      if (p) out.set(id, orbitOffset(p.x, p.y, r.cx, r.cy, a));
    }
  }
  return out;
}

// ---- the hover card ----

/** The hover card's size on screen: its width, and the height it keeps room for. */
export const CARD = { w: 270, h: 130, pad: 8 } as const;

/** Where the hover card goes in a `box`-sized viewport for a star at (sx, sy)
 *  with `r` pixels round it kept clear: to its right, else its left, else
 *  (a narrow map) below it, else above, always inside the viewport. */
export function cardPlace(
  sx: number,
  sy: number,
  r: number,
  box: { w: number; h: number },
): { left: number; top?: number; bottom?: number } {
  const { w, h, pad } = CARD;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const beside = clamp(sy - 24, pad, box.h - h);
  if (sx + r + w <= box.w - pad) return { left: sx + r, top: beside };
  if (sx - r - w >= pad) return { left: sx - r - w, top: beside };
  const left = clamp(sx - w / 2, pad, box.w - w - pad);
  if (sy + r + h <= box.h - pad) return { left, top: sy + r };
  return { left, bottom: Math.max(pad, box.h - (sy - r)) };
}

/** The hover card's line on what an agent is doing: the question it's
 *  asking when it waits on you, else the latest line on its screen, else
 *  the last thing it was asked. */
export function cardLine(
  state: StarState,
  got: { screen?: string | null; ask?: string | null; prompt?: string | null },
): { label: string; text: string } | null {
  const clean = (t: string | null | undefined) => t?.replace(/\s+/g, " ").trim() || null;
  const ask = clean(got.ask);
  const screen = clean(got.screen);
  const prompt = clean(got.prompt);
  if (state === "waiting" && ask) return { label: "Asking", text: ask };
  if (screen) return { label: state === "running" ? "Now" : "Last", text: screen };
  if (prompt) return { label: "Asked", text: prompt };
  return null;
}
