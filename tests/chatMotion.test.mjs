import test from 'node:test';
import assert from 'node:assert/strict';
import { SPRING, springAt, springCss, springSettle } from '../src/nebula/motion.ts';
import { glideOffsets, landPlan, morphPlan, pillBuild, seenWait, steppedSpring } from '../src/web/chatMotionPlan.ts';

test('the spring starts at 0, is about 0.99 once settled, and never goes back', () => {
  assert.equal(springAt(0, 16), 0);
  const end = springSettle(16);
  assert.ok(Math.abs(springAt(end, 16) - 0.995) < 1e-6);
  assert.ok(end > 0.45 && end < 0.48, `settles in ${end}s`);
  let last = 0;
  for (let t = 0; t <= 1; t += 0.01) {
    const v = springAt(t, SPRING.omega);
    assert.ok(v >= last, `falls back at ${t}`);
    last = v;
  }
});

test('the spring as CSS is a linear() from 0 to 1', () => {
  const css = springCss(16);
  assert.match(css, /^linear\(0, [\d., ]+, 1\)$/);
  const points = css.slice(7, -1).split(', ').map(Number);
  assert.equal(points.length, 33);
  assert.deepEqual(points.toSorted((a, b) => a - b), points);
});

test('a new row at the foot of a chat pinned to the bottom slides the rows above up from where they were', () => {
  // A 70px row came in at the bottom: everything above stands 70px higher.
  const rows = [
    { before: 300, after: 230, height: 120 },
    { before: 520, after: 450, height: 60 },
  ];
  assert.deepEqual(glideOffsets(rows, 700, false), [70, 70]);
});

test('a row out of view before and after the change does not glide', () => {
  const rows = [
    { before: -500, after: -570, height: 100 },
    { before: 40, after: -30, height: 100 },
    { before: 400, after: 400, height: 50 },
  ];
  assert.deepEqual(glideOffsets(rows, 700, false), [null, 70, null]);
});

test('under Reduce motion no row gets a transform: rows go to their place at once', () => {
  const rows = [
    { before: 300, after: 230, height: 120 },
    { before: 520, after: 450, height: 60 },
  ];
  assert.deepEqual(glideOffsets(rows, 700, true), [null, null]);
  assert.equal(morphPlan({ left: 10, top: 780, width: 370, height: 44 }, { left: 120, top: 700, width: 258, height: 40 }, { box: { left: 46, top: 11 }, bubble: { left: 14, top: 9 } }, true), null);
  assert.equal(landPlan({ left: 12, top: 700, width: 64, height: 40 }, { left: 12, top: 300, width: 342, height: 440 }, true), null);
  assert.equal(pillBuild([60, 72], null, true), null);
});

test('steps of a spring add up: it starts where it was and ends at the last step exactly', () => {
  const { duration, frames } = steppedSpring(0, [{ at: 80, to: 50 }, { at: 160, to: 90 }], 16, 16);
  assert.equal(duration, 160 + Math.ceil(springSettle(16) * 1000));
  assert.equal(frames[0].offset, 0);
  assert.equal(frames[0].value, 0);
  assert.deepEqual(frames.at(-1), { offset: 1, value: 90 });
  // Still nothing before the first step is let go.
  assert.equal(frames.find((f) => f.offset * duration >= 64).value, 0);
  for (let i = 1; i < frames.length; i++) assert.ok(frames[i].value >= frames[i - 1].value, 'never shrinks');
});

test('a fresh pill shows its dot first, then each word 80ms after the last, its width springing from none', () => {
  const plan = pillBuild([62, 76, 132], null, false);
  assert.deepEqual(plan.delays, [80, 160, 240]);
  assert.equal(plan.width.frames[0].value, 0);
  assert.equal(plan.width.frames.at(-1).value, 132);
});

test('a new word in a pill already up starts at once, from the width it had', () => {
  const plan = pillBuild([62, 120], 98, false);
  assert.deepEqual(plan.delays, [0, 80]);
  assert.equal(plan.width.frames[0].value, 98);
  assert.equal(plan.width.frames.at(-1).value, 120);
});

test('your message starts as the reply box and its text where it was typed', () => {
  const box = { left: 10, top: 780, width: 370, height: 44 };
  const bubble = { left: 120, top: 700, width: 258, height: 40 };
  const plan = morphPlan(box, bubble, { box: { left: 46, top: 11 }, bubble: { left: 14, top: 9 } }, false);
  assert.deepEqual(plan.frame, { left: 10, top: 700, width: 370, height: 124 });
  assert.equal(plan.clip.from, 'inset(80px 0px 0px 0px round 22px)');
  assert.equal(plan.clip.to, 'inset(0px 2px 84px 110px round 20px)');
  assert.deepEqual(plan.text, { x: -78, y: 82 });
  assert.equal(plan.duration, 200);
});

test('the reply grows out of the waiting bubble from its bottom left corner, wide in 150ms, tall on the glide', () => {
  const dots = { left: 12, top: 700, width: 64, height: 40 };
  const reply = { left: 12, top: 300, width: 342, height: 440 };
  const plan = landPlan(dots, reply, false, 16);
  assert.equal(plan.frames[0].clipPath, 'inset(400px 278px 0px 0px round 20px)');
  assert.equal(plan.frames[0].transform, 'translate(0px, 0px)');
  assert.deepEqual(plan.frames.at(-1), { offset: 1, transform: 'translate(0px, 0px)', clipPath: 'inset(0px 0px 0px 0px round 20px)' });
  // At 160ms it's as wide as the reply, and still growing upward.
  const at160 = plan.frames.find((f) => Math.round(f.offset * plan.duration) === 160);
  assert.match(at160.clipPath, /^inset\((\d+(\.\d)?)px 0px 0px 0px round 20px\)$/);
  assert.ok(parseFloat(at160.clipPath.slice(6)) > 20);
  assert.equal(plan.duration, Math.ceil(springSettle(16) * 1000));
  assert.equal(plan.sweep, 250);
  assert.equal(landPlan(null, reply, false), null);
});

test('Seen shows 500ms after the send, however soon it came', () => {
  assert.equal(seenWait(1000, 1000, false), 500);
  assert.equal(seenWait(1000, 1200, false), 300);
  assert.equal(seenWait(1000, 1900, false), 0);
  assert.equal(seenWait(null, 1900, false), 0);
  assert.equal(seenWait(1000, 1200, true), 0);
});
