import test from 'node:test';
import assert from 'node:assert/strict';
import { MORPH_MS, SEEN_DELAY_MS, SPRING, SWEEP_MS, WIDEN_MS, WORD_STEP_MS, springAt, springCss, springSettle } from '../src/nebula/motion.ts';

test('springAt is 0 at the start, about 0.99 once settled, and never goes back', () => {
  assert.equal(springAt(0, 16), 0);
  const settle = springSettle(16);
  assert.ok(Math.abs(springAt(settle / 1000, 16) - 0.995) < 0.001, `springAt at settle: ${springAt(settle / 1000, 16)}`);
  let last = 0;
  for (let ms = 1; ms <= 2000; ms++) {
    const v = springAt(ms / 1000, 16);
    assert.ok(v >= last && v < 1, `not monotonic at ${ms}ms`);
    last = v;
  }
});

test('the spring settles in about 464ms at ω 16, sooner when stiffer', () => {
  assert.equal(springSettle(16), 464);
  assert.equal(springSettle(SPRING.omega), 464);
  assert.equal(springSettle(18), 413);
  assert.equal(springSettle(14), 531);
});

test('springCss is a linear() easing from 0 to 1 that follows the spring', () => {
  const css = springCss(16);
  const m = /^linear\((.*)\)$/.exec(css);
  assert.ok(m, css);
  const stops = m[1].split(', ').map(Number);
  assert.equal(stops.length, 41);
  assert.equal(stops[0], 0);
  assert.equal(stops[stops.length - 1], 1);
  assert.ok(stops.every((v, i) => Number.isFinite(v) && (i === 0 || v >= stops[i - 1])));
  // Fast, then a long soft tail: 17% there a tenth of the time in, 88% halfway.
  assert.equal(stops[4], 0.1707);
  assert.equal(stops[20], 0.8849);
});

test('the shared timings are the ones measured from Duet', () => {
  assert.deepEqual(
    { omega: SPRING.omega, MORPH_MS, SEEN_DELAY_MS, WORD_STEP_MS, WIDEN_MS, SWEEP_MS },
    { omega: 16, MORPH_MS: 200, SEEN_DELAY_MS: 500, WORD_STEP_MS: 80, WIDEN_MS: 150, SWEEP_MS: 250 },
  );
});
