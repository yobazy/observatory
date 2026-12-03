// One clock for every looping status animation: a dot that starts pulsing
// when its row mounts would otherwise pulse out of step with the rest of the
// list, so a column of working threads shimmers instead of breathing
// together. Each loop is pinned to phase 0 of the document's timeline as it
// starts. A loop scrolled out of sight, or in a hidden window, drops its
// animation altogether (one shared IntersectionObserver marks it), and when
// it shows again it restarts and is pinned again, back in step.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/ui/shared-animation-clock.ts and the
// offscreen pause in src/renderer/src/assets/main.css.

/** The @keyframes that loop to say a status (styles.css). */
export const STATUS_LOOPS: ReadonlySet<string> = new Set([
  "breathe",
  "beckon",
  "status-spin",
  "pip-breathe",
  "warm-breathe",
  "status-blink",
  "avatar-pulse",
]);

/** The slice of the Web Animations API the clock uses. */
interface Anim {
  animationName?: string;
  startTime: unknown;
}
interface Animated {
  getAnimations?: (o?: { subtree?: boolean }) => Anim[];
}

/** Pin `el`'s running loops named in `names` (pseudo-elements' too) to
 *  phase 0 of the shared clock. How many it moved. */
export function anchorLoops(el: Animated, names: ReadonlySet<string> = STATUS_LOOPS): number {
  if (typeof el.getAnimations !== "function") return 0;
  let moved = 0;
  for (const a of el.getAnimations({ subtree: true })) {
    if (a.animationName && names.has(a.animationName) && a.startTime !== 0) {
      a.startTime = 0;
      moved++;
    }
  }
  return moved;
}

/** What to do with a looping element the observer reports on: stop its
 *  loop while it's out of sight, start it again when it's back, and stop
 *  watching it once it has left the page. */
export function offscreenStep(e: { isIntersecting: boolean; connected: boolean }): "show" | "hide" | "forget" {
  if (!e.connected) return "forget";
  return e.isIntersecting ? "show" : "hide";
}

/** The attribute that stops a loop out of sight (styles.css). */
export const OFFSCREEN = "data-anim-offscreen";
/** Set on every element the clock looks after, so CSS can find them. */
export const LOOPING = "data-anim-loop";
/** Set on the root while the window is hidden. */
export const HIDDEN = "data-window-hidden";

let started = false;

/** Start the clock: once per window. */
export function startAnimationClock(doc: Document = document) {
  if (started) return;
  started = true;
  const io =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const el = entry.target;
            const step = offscreenStep({ isIntersecting: entry.isIntersecting, connected: el.isConnected });
            if (step === "forget") io?.unobserve(el);
            else if (step === "hide") el.setAttribute(OFFSCREEN, "");
            else el.removeAttribute(OFFSCREEN);
          }
        })
      : null;
  doc.addEventListener(
    "animationstart",
    (e) => {
      if (!STATUS_LOOPS.has(e.animationName) || !(e.target instanceof Element)) return;
      anchorLoops(e.target);
      if (!e.target.hasAttribute(LOOPING)) {
        e.target.setAttribute(LOOPING, "");
        io?.observe(e.target);
      }
    },
    true,
  );
  const hidden = () => doc.documentElement.toggleAttribute(HIDDEN, doc.hidden);
  doc.addEventListener("visibilitychange", hidden);
  hidden();
}
