// How the chat moves (S109 to S111): the numbers measured from Duet, shared
// by the desktop Read view, the phone web view and the iPhone app. Movement
// follows a critically damped spring, which starts fast and has a long soft
// tail, rather than a cubic-bezier. Kept free of the app and of React, so
// `mobile/` imports it as `@shared/nebula/motion` and the tests run under
// plain Node.

/** The chat's spring: ω in rad/s. Duet's moves fit 14 to 18. */
export const SPRING = { omega: 16 };

/** Your message leaving the reply box for its bubble, in ms. */
export const MORPH_MS = 200;
/** "Seen" shows this long after the send, in ms. */
export const SEEN_DELAY_MS = 500;
/** The pill's words arrive this far apart, in ms. */
export const WORD_STEP_MS = 80;
/** The waiting bubble widening to the reply's size, in ms. */
export const WIDEN_MS = 150;
/** The reply's text revealed left to right, in ms. */
export const SWEEP_MS = 250;

/** How far a critically damped spring has gone at `t` seconds, from 0 to 1:
 *  1 − (1 + ωt)·e^(−ωt). */
export function springAt(t: number, omega: number = SPRING.omega): number {
  if (t <= 0) return 0;
  const x = omega * t;
  return 1 - (1 + x) * Math.exp(-x);
}

/** How long the spring takes to reach 99.5% of the way, in ms (about 464 ms
 *  at ω 16). Use it as the duration of a move on `springCss`. */
export function springSettle(omega: number = SPRING.omega): number {
  // (1 + x)·e^(−x) = 0.005, solved for x = ωt by Newton's method.
  let x = 7;
  for (let i = 0; i < 20; i++) {
    const f = (1 + x) * Math.exp(-x) - 0.005;
    const df = -x * Math.exp(-x);
    x -= f / df;
  }
  return Math.round((x / omega) * 1000);
}

/** The spring as a CSS easing, `linear(0, …, 1)`, sampled over
 *  `springSettle(omega)`. Give a move that duration (or a shorter one, for a
 *  stiffer spring of the same shape). */
export function springCss(omega: number = SPRING.omega, samples = 40): string {
  const settle = springSettle(omega) / 1000;
  const out: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const v = i === samples ? 1 : springAt((settle * i) / samples, omega);
    out.push(String(Math.round(v * 10_000) / 10_000));
  }
  return `linear(${out.join(", ")})`;
}
