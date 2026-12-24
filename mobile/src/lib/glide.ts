// The numbers the iPhone app's chat moves by (S111), worked out from the
// shared ones (@shared/nebula/motion) so they can be tested without React
// Native: Animated.spring's config for the shared spring, where each row
// glides from, and when each of the pill's words comes in.
import { SPRING, SWEEP_MS, WORD_STEP_MS, springAt, springSettle } from "@shared/nebula/motion";

/** Animated.spring's config for a critically damped spring of `omega`:
 *  stiffness ω², damping 2ω, mass 1, so it moves as springAt says. */
export function springConfig(omega: number = SPRING.omega) {
  return { stiffness: omega * omega, damping: 2 * omega, mass: 1, restDisplacementThreshold: 0.5, restSpeedThreshold: 0.5 } as const;
}

/** A glide under way: where it started (px from its place) and when (ms). */
export interface Run {
  from: number;
  at: number;
  /** It keeps pace with something that takes this long (your message on its
   *  way to its bubble): over in that time, on the same curve. */
  ms?: number;
}

/** How far from its place a gliding row is `now`, in px. */
export function offsetNow(run: Run | null | undefined, now: number, omega: number = SPRING.omega): number {
  if (!run) return 0;
  return run.from * (1 - (run.ms ? pace((now - run.at) / run.ms) : springAt((now - run.at) / 1000, omega)));
}

/** Where each row that moved should glide from, in px on screen (positive
 *  is down): its top before the change less its top after, plus whatever
 *  glide it's still part way through. Only rows on screen (`view` is the
 *  screen's top and bottom) and only moves of half a point or more. A move
 *  longer than `most` reads as a jump, not a glide: then every row simply
 *  takes its place (a long reply landing, the list laid out anew). */
export function glideOffsets(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, { top: number; height: number }>,
  view: { top: number; bottom: number },
  now: number,
  runs: ReadonlyMap<string, Run> = new Map(),
  most = Infinity,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, was] of before) {
    const is = after.get(id);
    if (!is) continue;
    const moved = was - is.top;
    if (Math.abs(moved) < 0.5) continue;
    const top = Math.min(was, is.top);
    const bottom = Math.max(was, is.top) + is.height;
    if (bottom < view.top || top > view.bottom) continue;
    if (Math.abs(moved) > most) return new Map();
    out.set(id, moved + offsetNow(runs.get(id), now));
  }
  return out;
}

/** Where rows that have just come glide from: as far off as the nearest row
 *  over them, so they come up as one and never pass over each other. None
 *  where that one isn't moving. */
export function followOffsets(come: readonly string[], after: ReadonlyMap<string, { top: number; height: number }>, moves: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  if (!come.length || !moves.size) return out;
  const newer = new Set(come);
  for (const id of come) {
    const is = after.get(id);
    if (!is) continue;
    let near: string | null = null;
    let top = -Infinity;
    for (const [other, at] of after) if (!newer.has(other) && at.top < is.top && at.top > top) [near, top] = [other, at.top];
    const by = near === null ? undefined : moves.get(near);
    if (by) out.set(id, by);
  }
  return out;
}

/** When each of the pill's `n` words comes in, in ms from the first: one
 *  every WORD_STEP_MS, or all at once under Reduce Motion. */
export function wordTimes(n: number, still: boolean): number[] {
  return Array.from({ length: n }, (_, i) => (still ? 0 : i * WORD_STEP_MS));
}

/** A reply's chips come in after its text has swept in, `step` ms apart. */
export function chipDelay(i: number, step = 60): number {
  return SWEEP_MS + step * i;
}

/** The spring's shape squeezed into a fixed time, as an Animated easing
 *  (0 to 1 over the run): for a move that must end on time, such as your
 *  message reaching its bubble in MORPH_MS. */
export function springEase(omega: number = SPRING.omega): (p: number) => number {
  // The shared spring counts in seconds.
  const settle = springSettle(omega);
  const end = springAt(settle, omega);
  return (p) => (p >= 1 ? 1 : springAt(p * settle, omega) / end);
}

/** springEase, as a glide that keeps pace with something goes. */
const pace = springEase();

/** Once what's been drawn is on screen. A native animation begun with the
 *  layout it's for can reach the screen before it, and shows a frame of its
 *  start in the old one. */
export const onceShown = (go: () => void): void => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(go);
  else go();
};
