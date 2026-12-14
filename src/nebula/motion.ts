// How the chat moves (S109 to S111), measured from Duet: a critically
// damped spring that starts fast and has a long soft tail, plus the few
// timings around it. Shared by the Read view, the phone web view and the
// iPhone app (`@shared/nebula/motion`), so no app or React imports.

/** The spring: ω in rad/s. Duet's movements fit 14 to 18. */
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
