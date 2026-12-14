// How the chat moves (S109 to S111), measured from Duet: a critically
// damped spring that starts fast and has a long soft tail, plus the few
// timings around it. Shared by the Read view, the phone web view and the
// iPhone app (`@shared/nebula/motion`), so no app or React imports.

/** The spring: ω in rad/s. Duet's movements fit 14 to 18. It's the app's
 *  smooth spring at duration 2π/16 (SPRINGS.chat), which styles.css has as
 *  --t-chat with --ease-smooth, so the chat's CSS (arrival.css) moves on it
 *  too. */
export const SPRING = { omega: 16 };

/** Your message leaving the reply box for its bubble. */
export const MORPH_MS = 200;
/** From the send to Seen. */
export const SEEN_DELAY_MS = 500;
/** Between the pill's words. */
export const WORD_STEP_MS = 80;
/** The waiting bubble widening to the reply's size. */
export const WIDEN_MS = 150;
/** The reply's text revealed left to right. */
export const SWEEP_MS = 250;

/** How far a critically damped spring has gone, 0 to 1, `t` seconds after
 *  it was let go: 1 − (1 + ωt)·e^(−ωt). */
export function springAt(t: number, omega: number = SPRING.omega): number {
  if (t <= 0) return 0;
  const x = omega * t;
  return 1 - (1 + x) * Math.exp(-x);
}

/** The time, in seconds, the spring takes to reach 99.5% of the way. */
export function springSettle(omega: number = SPRING.omega): number {
  // (1 + x)·e^(−x) = 0.005, solved for x by Newton's method.
  let x = 7;
  for (let i = 0; i < 20; i++) {
    const f = (1 + x) * Math.exp(-x) - 0.005;
    const df = -x * Math.exp(-x);
    x -= f / df;
  }
  return x / omega;
}

/** The spring as a CSS easing, a `linear()` sampling it over
 *  `springSettle(omega)`: use that as the duration. */
export function springCss(omega: number = SPRING.omega, samples = 32): string {
  const end = springSettle(omega);
  const points: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const v = i === samples ? 1 : springAt((end * i) / samples, omega);
    points.push(String(Math.round(v * 1000) / 1000));
  }
  return `linear(${points.join(", ")})`;
}

// ---- The app's motion system (docs/MOTION.md) ----
// Apple's springs, described the way SwiftUI does: a duration `d` (seconds,
// how long it takes to get most of the way) and a bounce `b` (0 none, 0.3
// a visible overshoot). With mass 1 they are stiffness (2π/d)² and damping
// 4π(1 − b)/d. styles.css carries the same curves as `linear()` easings
// (--ease-smooth, --ease-snappy, --ease-bouncy) over the settle times
// below as durations (--t-*); a test keeps the two in step.

export interface Spring {
  /** SwiftUI's duration, in seconds. */
  duration: number;
  /** SwiftUI's bounce, 0 to 1. */
  bounce: number;
  stiffness: number;
  damping: number;
  /** Seconds until it stays within 0.2% of where it's going: the CSS
   *  duration to pair with its `linear()` easing. */
  settle: number;
}

/** How close to the end counts as there (the tail past it is under a pixel). */
const SETTLED = 0.002;

/** A spring from SwiftUI's duration and bounce. */
export function spring(duration: number, bounce = 0): Spring {
  const omega = (2 * Math.PI) / duration;
  const zeta = 1 - bounce;
  let settle: number;
  if (zeta >= 1) {
    // (1 + x)·e^(−x) = SETTLED, by Newton's method, x = ωt.
    let x = 8;
    for (let i = 0; i < 20; i++) x -= ((1 + x) * Math.exp(-x) - SETTLED) / (-x * Math.exp(-x));
    settle = x / omega;
  } else {
    // Under the envelope e^(−ζωt)/√(1 − ζ²).
    settle = -Math.log(SETTLED * Math.sqrt(1 - zeta * zeta)) / (zeta * omega);
  }
  return { duration, bounce, stiffness: omega * omega, damping: 4 * Math.PI * zeta / duration, settle };
}

/** Where a spring let go from rest is, 0 to 1 (and past 1 with bounce),
 *  `t` seconds in. */
export function springValue(s: Spring, t: number): number {
  if (t <= 0) return 0;
  const omega = (2 * Math.PI) / s.duration;
  const zeta = 1 - s.bounce;
  if (zeta >= 1) return 1 - (1 + omega * t) * Math.exp(-omega * t);
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
}

/** Apple's three kinds, by bounce: smooth for most things, snappy where it
 *  should feel quick to answer, bouncy for a once-off "it happened". */
export const SMOOTH = 0;
export const SNAPPY = 0.15;
export const BOUNCY = 0.3;

/** The app's springs, one per role (the --t-* tokens). */
export const SPRINGS = {
  /** A highlight, a chevron, a color. */
  micro: spring(0.2, SMOOTH),
  /** A popover, a fold, a list reflowing, a toast. */
  ui: spring(0.3, SNAPPY),
  /** A view or sheet changing. */
  view: spring(0.35, SMOOTH),
  /** A drag let go. */
  gesture: spring(0.4, SNAPPY),
  /** A drag let go with a fling. */
  flung: spring(0.4, BOUNCY),
  /** The chat gliding (S109), measured from Duet: SPRING. */
  chat: spring((2 * Math.PI) / SPRING.omega, SMOOTH),
};

/** The CSS durations, in ms, of the --t-* tokens: each spring's settle,
 *  rounded, and exits at about 0.6 of an entrance. */
export const T = {
  micro: 270,
  ui: 385,
  view: 470,
  gesture: 510,
  exit: 170,
  /** Something summoned by a key, the palette: opacity only. */
  key: 100,
  /** What still lays the page out as it moves (a fold's height): short. */
  layout: 240,
  /** The chat's spring (SPRINGS.chat): a reply landing. */
  chat: 530,
};

/** The same under Reduce motion, where each is a short crossfade
 *  (styles.css's prefers-reduced-motion :root block). */
export const T_REDUCED: typeof T = {
  micro: 120,
  ui: 150,
  view: 180,
  gesture: 180,
  exit: 100,
  key: 100,
  layout: 150,
  chat: 180,
};

/** A spring's shape as a CSS `linear()` easing, to run over `s.settle`.
 *  It samples the curve and keeps only the points a straight line between
 *  their neighbours can't stand in for (within `tolerance`), so the string
 *  stays short. The shape depends only on the bounce. */
export function springLinear(s: Spring, tolerance = 0.004, samples = 200): string {
  const pts: [number, number][] = [];
  for (let i = 0; i <= samples; i++) {
    const p = i / samples;
    pts.push([p, i === samples ? 1 : springValue(s, p * s.settle)]);
  }
  const keep = simplify(pts, tolerance);
  const r = (n: number, k: number) => String(Math.round(n * k) / k);
  return `linear(${keep.map(([p, v], i) => (i === 0 || i === keep.length - 1 ? r(v, 1000) : `${r(v, 1000)} ${r(p * 100, 10)}%`)).join(", ")})`;
}

/** Ramer–Douglas–Peucker on a curve's points, by vertical distance. */
function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let far = 0;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, v] = pts[i];
    const d = Math.abs(v - (a[1] + ((b[1] - a[1]) * (p - a[0])) / (b[0] - a[0])));
    if (d > far) [far, at] = [d, i];
  }
  if (far <= tol) return [a, b];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}

/** The value of a CSS `linear()` easing at progress `p` (0 to 1): for
 *  checking a written-out easing against the spring it stands for. */
export function linearAt(css: string, p: number): number {
  const body = css.trim().replace(/^linear\(/, "").replace(/\)$/, "");
  const stops = body.split(",").map((part) => part.trim().split(/\s+/));
  const pts: [number, number][] = stops.map(([v, at]) => [at ? parseFloat(at) / 100 : NaN, parseFloat(v)]);
  // Stops without a position are spread evenly between their neighbours.
  pts[0][0] = Number.isNaN(pts[0][0]) ? 0 : pts[0][0];
  const last = pts.length - 1;
  pts[last][0] = Number.isNaN(pts[last][0]) ? 1 : pts[last][0];
  for (let i = 1; i < last; i++) {
    if (!Number.isNaN(pts[i][0])) continue;
    let j = i;
    while (Number.isNaN(pts[j][0])) j++;
    for (let k = i; k < j; k++) pts[k][0] = pts[i - 1][0] + ((pts[j][0] - pts[i - 1][0]) * (k - i + 1)) / (j - i + 1);
  }
  if (p <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [p0, v0] = pts[i - 1];
    const [p1, v1] = pts[i];
    if (p <= p1) return p1 === p0 ? v1 : v0 + ((v1 - v0) * (p - p0)) / (p1 - p0);
  }
  return pts[last][1];
}

/** The curves for WAAPI and inline styles, same as the CSS tokens, with a
 *  cubic-bezier near each for a WebKit before `linear()` (17.2). */
export const EASE = {
  smooth: springLinear(spring(1, SMOOTH)),
  snappy: springLinear(spring(1, SNAPPY)),
  bouncy: springLinear(spring(1, BOUNCY)),
};
export const EASE_FALLBACK = {
  smooth: "cubic-bezier(0.32, 0.6, 0.14, 1)",
  snappy: "cubic-bezier(0.42, 0.9, 0.14, 1)",
  bouncy: "cubic-bezier(0.44, 1.3, 0.12, 1)",
};
