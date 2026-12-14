import test from 'node:test';
import assert from 'node:assert/strict';
import { glidePlan, growPlan, waitingDots } from '../src/nebula/glide.ts';

// A chat 600px tall on screen, pinned to the bottom: rows at their content
// tops, scrolled so the last one ends at the bottom.
const place = (top, height, kind) => ({ top, height, width: 300, ...(kind ? { kind } : {}) });
const snap = (rows, scroll) => ({ rows: new Map(rows), scroll });
const none = new Map();

const before = snap([['you', place(1000, 80)], ['seen', place(1096, 16)], ['pill', place(1128, 28)]], 556);

test('a row added above the pill in a pinned chat comes in where it is, and every row above it slides up by its height', () => {
  // The waiting bubble (46px + the 16px gap) comes in above the pill; pinned, the scroll follows.
  const after = snap([['you', place(1000, 80)], ['seen', place(1096, 16)], ['dots', place(1128, 46, 'waiting')], ['pill', place(1190, 28)]], 618);
  assert.deepEqual(glidePlan(before, after, 600, false), [
    { key: 'you', from: 62 },
    { key: 'seen', from: 62 },
  ]);
});

test('a row added in the middle comes in where it is, and only the rows that moved glide', () => {
  // Seen comes in under your message while the pill stays at the foot.
  const was = snap([['you', place(1000, 80)], ['pill', place(1096, 28)]], 524);
  const now = snap([['you', place(1000, 80)], ['seen', place(1096, 16)], ['pill', place(1128, 28)]], 556);
  assert.deepEqual(glidePlan(was, now, 600, false), [
    { key: 'you', from: 32 },
  ]);
});

test('a move mid-glide is only the new distance, added to the glide under way', () => {
  const was = snap([['you', place(1000, 80)]], 400);
  // Pinned, the chat scrolled on by 20px more: only those 20px are a new move.
  assert.deepEqual(glidePlan(was, snap([['you', place(1000, 80)]], 420), 600, false), [{ key: 'you', from: 20 }]);
});

test('a row added at the foot slides up with the rest, and rows off screen before and after do not move', () => {
  const was = snap([['old', place(0, 100)], ['you', place(1000, 80)]], 480);
  const now = snap([['old', place(0, 100)], ['you', place(1000, 80)], ['new', place(1096, 62)]], 558);
  assert.deepEqual(glidePlan(was, now, 600, false), [
    { key: 'you', from: 78 },
    { key: 'new', from: 78 },
  ]);
  // Unfolding earlier turns pushed it down 2000px: it goes there at once.
  const far = snap([['you', place(3000, 80)]], 600);
  assert.deepEqual(glidePlan(snap([['you', place(1000, 80)]], 600), far, 600, false), []);
});

test('scrolling with nothing changed is not a move, and the first look has none', () => {
  assert.deepEqual(glidePlan(before, { ...before }, 600, false), []);
  assert.deepEqual(glidePlan(null, before, 600, false), []);
});

test('under Reduce motion no row gets a transform and the reply does not grow or sweep', () => {
  const after = snap([['you', place(1000, 80)], ['seen', place(1096, 16)], ['dots', place(1128, 46, 'waiting')], ['pill', place(1190, 28)]], 618);
  assert.deepEqual(glidePlan(before, after, 600, true), []);
  const dots = snap([['you', place(1000, 80)], ['dots', place(1096, 46, 'waiting')]], 542);
  const reply = snap([['you', place(1000, 80)], ['r', place(1096, 240, 'reply')]], 736);
  assert.equal(growPlan(dots, reply, none, true), null);
  assert.deepEqual(growPlan(dots, reply, none, false), { key: 'r', from: 194, width: 300, height: 46 });
});

test('the reply grows out of the waiting bubble, starting at its place and size', () => {
  const dots = snap([['you', place(1000, 80)], ['dots', { top: 1096, height: 46, width: 66, kind: 'waiting' }], ['pill', place(1158, 28)]], 586);
  // The reply lands where the dots were; pinned, the chat scrolls on by the difference.
  const reply = snap([['you', place(1000, 80)], ['r', { top: 1096, height: 240, width: 520, kind: 'reply' }]], 736);
  assert.deepEqual(growPlan(dots, reply, none, false), { key: 'r', from: 150, width: 66, height: 46 });
  // No waiting bubble before, or one still there: a reply just lands.
  assert.equal(growPlan(snap([['you', place(1000, 80)]], 480), reply, none, false), null);
  const both = snap([...reply.rows, ['dots2', place(1352, 46, 'waiting')]], 798);
  assert.equal(growPlan(dots, both, none, false), null);
});

test('the waiting dots show while it works or thinks, not while getting ready or after a reply', () => {
  const steps = [{ kind: 'you' }, { kind: 'steps' }];
  assert.equal(waitingDots({ phase: 'working' }, steps), true);
  assert.equal(waitingDots({ phase: 'thinking' }, steps), true);
  assert.equal(waitingDots({ phase: 'getting-ready' }, [{ kind: 'you' }]), false);
  assert.equal(waitingDots({ phase: 'thinking' }, [...steps, { kind: 'claude' }]), false);
  assert.equal(waitingDots({ phase: 'landed' }, [...steps, { kind: 'claude' }]), false);
});
