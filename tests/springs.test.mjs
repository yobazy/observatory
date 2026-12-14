import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EASE, SPRING, SPRINGS, T, T_REDUCED, linearAt, springAt, spring, springLinear, springValue } from '../src/nebula/motion.ts';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
/** A custom property's value in the first :root block of styles.css. */
const token = (name) => {
  const m = css.match(new RegExp(`\\n  --${name}:\\s*([^;]+);`));
  assert.ok(m, `--${name} is in styles.css`);
  return m[1].trim();
};

test("Spring(0.5, 0.3) is stiffness 157.9 and damping 17.6, as SwiftUI's", () => {
  const s = spring(0.5, 0.3);
  assert.equal(Math.round(s.stiffness * 10) / 10, 157.9);
  assert.equal(Math.round(s.damping * 10) / 10, 17.6);
});

test("the role springs have the stiffness and damping the phone's Animated.spring is given", () => {
  const sd = (s) => [Math.round(s.stiffness), Math.round(s.damping * 10) / 10];
  assert.deepEqual(sd(SPRINGS.micro), [987, 62.8]);
  assert.deepEqual(sd(SPRINGS.ui), [439, 35.6]);
  assert.deepEqual(sd(SPRINGS.view), [322, 35.9]);
  assert.deepEqual(sd(SPRINGS.gesture), [247, 26.7]);
  assert.deepEqual(sd(SPRINGS.flung), [247, 22]);
});

test('a spring settles in 1.35 of its duration when smooth, 1.28 snappy and about 1.5 bouncy', () => {
  assert.equal(Math.round((spring(1, 0).settle) * 100) / 100, 1.35);
  assert.equal(Math.round((spring(1, 0.15).settle) * 100) / 100, 1.28);
  assert.equal(Math.round((spring(1, 0.3).settle) * 100) / 100, 1.49);
  // Settled means it stays within 0.2% from then on.
  for (const b of [0, 0.15, 0.3]) {
    const s = spring(0.3, b);
    for (let t = s.settle; t < s.settle * 3; t += 0.001) assert.ok(Math.abs(springValue(s, t) - 1) <= 0.002 + 1e-9, `b ${b} at ${t}`);
  }
});

test('only the bouncy spring goes past its end, by about 5%', () => {
  const peak = (b) => Math.max(...Array.from({ length: 400 }, (_, i) => springValue(spring(0.4, b), i / 400)));
  assert.ok(peak(0) <= 1);
  assert.ok(peak(0.15) < 1.01, `snappy peaks at ${peak(0.15)}`);
  assert.ok(peak(0.3) > 1.04 && peak(0.3) < 1.05, `bouncy peaks at ${peak(0.3)}`);
});

test('a linear() easing traces its spring within 1%, from 0 to 1', () => {
  for (const b of [0, 0.15, 0.3]) {
    const s = spring(0.35, b);
    const ease = springLinear(s);
    assert.match(ease, /^linear\(0, .*, 1\)$/);
    for (let p = 0; p <= 1; p += 0.005) {
      const want = springValue(s, p * s.settle);
      assert.ok(Math.abs(linearAt(ease, p) - want) < 0.01, `b ${b} at ${p}: ${linearAt(ease, p)} vs ${want}`);
    }
  }
});

test("linearAt reads a CSS linear() with and without stop positions", () => {
  assert.equal(linearAt('linear(0, 0.5 25%, 1)', 0.25), 0.5);
  assert.equal(linearAt('linear(0, 0.5 25%, 1)', 0.625), 0.75);
  // Unpositioned stops share the room between their neighbours.
  assert.equal(linearAt('linear(0, 0.2, 0.8, 1)', 1 / 3), 0.2);
  assert.equal(linearAt('linear(0, 0.2, 0.8, 1)', 2 / 3), 0.8);
});

test("styles.css's easings are motion.ts's springs", () => {
  assert.equal(token('ease-smooth'), EASE.smooth);
  assert.equal(token('ease-snappy'), EASE.snappy);
  assert.equal(token('ease-bouncy'), EASE.bouncy);
});

test("styles.css's durations are motion.ts's T, each its spring's settle time", () => {
  for (const [name, ms] of Object.entries(T)) assert.equal(token(`t-${name}`), `${ms}ms`);
  for (const role of ['micro', 'ui', 'view', 'gesture', 'chat']) {
    const settle = SPRINGS[role].settle * 1000;
    assert.ok(Math.abs(T[role] - settle) < 5, `${role}: ${T[role]} vs ${settle}`);
  }
  // Leaving takes about 0.6 of a view's spring.
  assert.ok(T.exit >= 150 && T.exit <= 200);
});

test("under Reduce motion the CSS durations are motion.ts's T_REDUCED, each a short fade", () => {
  const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  /* Nothing travels'));
  const body = block.slice(0, block.indexOf('\n  }\n'));
  for (const [name, ms] of Object.entries(T_REDUCED)) {
    const m = body.match(new RegExp(`--t-${name}:\\s*([^;]+);`));
    assert.ok(m, `--t-${name} is set under Reduce motion`);
    assert.equal(m[1], `${ms}ms`);
    assert.ok(ms <= 180 && ms <= T[name]);
  }
});

test("the chat's Duet spring is --ease-smooth over --t-chat, so arrival.css lands on the spring the chat glides on", () => {
  for (let ms = 0; ms <= T.chat; ms += 5) {
    const css = linearAt(token('ease-smooth'), ms / T.chat);
    const chat = springAt(ms / 1000, SPRING.omega);
    assert.ok(Math.abs(css - chat) < 0.01, `${ms}ms: ${css} vs ${chat}`);
  }
});
