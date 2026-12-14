// What the phone's chat does when it moves (S110), worked out without the
// page so it can be tested: which rows glide and from where, the pill's
// width as its words arrive, the send morph and the reply growing out of
// the waiting bubble. chatMotion.ts measures the page, asks here, and plays
// the answers. Under Reduce motion every answer is "nothing moves".
import { MORPH_MS, SEEN_DELAY_MS, SPRING, SWEEP_MS, WIDEN_MS, WORD_STEP_MS, springAt, springSettle } from "../nebula/motion.ts";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A row of the chat: where it stood on screen before the change (its
 *  layout top, plus any glide it was still part way through) and where it
 *  stands now, both from the top of the scroller's view. */
export interface RowMove {
  before: number;
  after: number;
  height: number;
}

/** How far each row starts from its new place (px, down is positive), or
 *  null for one that stays: it didn't move, or it was out of view before
 *  and after. Under Reduce motion, nothing glides. */
export function glideOffsets(rows: readonly RowMove[], view: number, reduced: boolean): (number | null)[] {
  return rows.map((r) => {
    if (reduced) return null;
    const dy = r.before - r.after;
    if (Math.abs(dy) < 0.5) return null;
    const seen = (top: number) => top < view && top + r.height > 0;
    return seen(r.before) || seen(r.after) ? dy : null;
  });
}

/** The spring's duration, in ms. */
export function settleMs(omega: number = SPRING.omega): number {
  return Math.round(springSettle(omega) * 1000);
}

/** A value springing through steps, each let go at its own time: the
 *  spring is linear, so the steps add up. Returns the duration (ms) and
 *  keyframes (offset 0 to 1) sampled every `frameMs`, for an animation
 *  played with a linear easing. */
export function steppedSpring(
  from: number,
  steps: readonly { at: number; to: number }[],
  omega: number = SPRING.omega,
  frameMs = 16,
): { duration: number; frames: { offset: number; value: number }[] } {
  const last = steps.length ? Math.max(...steps.map((s) => s.at)) : 0;
  const duration = Math.max(frameMs, Math.ceil(last + springSettle(omega) * 1000));
  const at = (t: number) => {
    let v = from;
    let prev = from;
    for (const s of steps) {
      v += (s.to - prev) * springAt((t - s.at) / 1000, omega);
      prev = s.to;
    }
    return v;
  };
  const end = steps.length ? steps[steps.length - 1].to : from;
  const frames: { offset: number; value: number }[] = [];
  for (let t = 0; t < duration; t += frameMs) frames.push({ offset: t / duration, value: Math.round(at(t) * 10) / 10 });
  frames.push({ offset: 1, value: end });
  return { duration, frames };
}

/** The pill building: the dot shows alone, then each word fades in
 *  WORD_STEP_MS after the last, and the words' width springs to fit each
 *  one. `ends` is where each word ends, from the first word's start. A
 *  fresh pill starts from no width; a new word in a pill already up
 *  starts from the width it had. Null under Reduce motion: the pill just
 *  fades. */
export function pillBuild(
  ends: readonly number[],
  from: number | null,
  reduced: boolean,
): { delays: number[]; width: ReturnType<typeof steppedSpring> } | null {
  if (reduced || !ends.length) return null;
  // A fresh pill shows its dot first; a changed one starts at once.
  const first = from === null ? WORD_STEP_MS : 0;
  const delays = ends.map((_, i) => first + i * WORD_STEP_MS);
  return { delays, width: steppedSpring(from ?? 0, ends.map((to, i) => ({ at: delays[i], to }))) };
}

/** Your message leaving the reply box: the bubble's shape starts as the
 *  box and shrinks into the bubble, and its text starts where it was typed.
 *  `clip` is each end of the shape as insets from `frame`, the smallest box
 *  holding both; `text` is how far the text starts from its place. Null
 *  under Reduce motion: the bubble is just there. */
export function morphPlan(
  box: Box,
  bubble: Box,
  pad: { box: { left: number; top: number }; bubble: { left: number; top: number } },
  reduced: boolean,
): { frame: Box; clip: { from: string; to: string }; text: { x: number; y: number }; duration: number } | null {
  if (reduced) return null;
  const left = Math.min(box.left, bubble.left);
  const top = Math.min(box.top, bubble.top);
  const right = Math.max(box.left + box.width, bubble.left + bubble.width);
  const bottom = Math.max(box.top + box.height, bubble.top + bubble.height);
  const frame = { left, top, width: right - left, height: bottom - top };
  const inset = (b: Box, round: number) =>
    `inset(${px(b.top - top)} ${px(right - b.left - b.width)} ${px(bottom - b.top - b.height)} ${px(b.left - left)} round ${round}px)`;
  return {
    frame,
    clip: { from: inset(box, Math.min(22, box.height / 2)), to: inset(bubble, 20) },
    text: { x: box.left + pad.box.left - (bubble.left + pad.bubble.left), y: box.top + pad.box.top - (bubble.top + pad.bubble.top) },
    duration: MORPH_MS,
  };
}

/** The waiting bubble becoming the reply: the reply starts as the dots'
 *  bubble, held by its bottom left corner, and grows to its own size while
 *  its text is revealed left to right. It widens over WIDEN_MS; it grows
 *  upward on the glide's spring, so its top keeps to the rows above as they
 *  slide up to make room. Keyframes sampled every `frameMs`, for a linear
 *  easing. Null under Reduce motion, or with no waiting bubble to grow
 *  from: the reply fades in as before. */
export function landPlan(
  dots: Box | null,
  reply: Box,
  reduced: boolean,
  frameMs = 16,
): { duration: number; frames: { offset: number; transform: string; clipPath: string }[]; sweep: number } | null {
  if (reduced || !dots) return null;
  const right = Math.max(0, reply.width - dots.width);
  const top = Math.max(0, reply.height - dots.height);
  const x = dots.left - reply.left;
  const y = dots.top + dots.height - (reply.top + reply.height);
  const settle = springSettle(SPRING.omega);
  const duration = Math.ceil(settle * 1000);
  const frames = [];
  for (let t = 0; t <= duration; t += frameMs) {
    const up = 1 - springAt(t / 1000);
    const wide = 1 - (t >= WIDEN_MS ? 1 : springAt((t / WIDEN_MS) * settle));
    frames.push({
      offset: Math.min(1, t / duration),
      transform: `translate(${px(x * up)}, ${px(y * up)})`,
      clipPath: `inset(${px(top * up)} ${px(right * wide)} 0px 0px round 20px)`,
    });
  }
  frames[frames.length - 1] = { offset: 1, transform: "translate(0px, 0px)", clipPath: "inset(0px 0px 0px 0px round 20px)" };
  return { duration, frames, sweep: SWEEP_MS };
}

/** How long a Seen that has just come waits before it shows, so it comes
 *  SEEN_DELAY_MS after the send (ms since the page loaded, as
 *  performance.now gives them). None under Reduce motion. */
export function seenWait(sentAt: number | null, now: number, reduced: boolean): number {
  if (reduced || sentAt === null) return 0;
  return Math.max(0, Math.round(SEEN_DELAY_MS - (now - sentAt)));
}

function px(n: number): string {
  return `${Math.round(n * 10) / 10}px`;
}
