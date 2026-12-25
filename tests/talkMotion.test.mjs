import test from 'node:test';
import assert from 'node:assert/strict';
import { followTo, justLanded, takeovers, talkPlan } from '../src/nebula/talkMotion.ts';
import { greeting } from '../src/nebula/talkRows.ts';

const spot = (kind, top, height = 40, left = 0) => ({ kind, top, left, height });
const VIEW = 600;

test('your message flies from the box, and what was there glides up to make room', () => {
  const was = new Map([['a', spot('pet', 500)]]);
  const now = new Map([['a', spot('pet', 440)], ['mine', spot('sending', 500)], ['dots', spot('typing', 550)]]);
  const plan = talkPlan(was, now, [], [['mine', 'sending'], ['dots', 'typing']], VIEW, true);
  assert.deepEqual([...plan.enter], [['mine', 'send'], ['dots', 'fade']]);
  assert.deepEqual(plan.glide.get('a'), { x: 0, y: 60 });
  assert.deepEqual(plan.leave, []);
});

test('only one message flies, and none does that you did not just send', () => {
  const now = new Map([['x', spot('me', 400)], ['y', spot('me', 460)]]);
  const came = [['x', 'me'], ['y', 'me']];
  assert.deepEqual([...talkPlan(new Map(), now, [], came, VIEW, true).enter.values()], ['send', 'fade']);
  assert.deepEqual([...talkPlan(new Map(), now, [], came, VIEW, false).enter.values()], ['fade', 'fade']);
});

test('once the log has it, your message carries on from the one on its way', () => {
  const was = new Map([['going', spot('sending', 500)]]);
  const now = new Map([['logged', spot('me', 480, 40, 30)]]);
  const plan = talkPlan(was, now, [['going', 'sending']], [['logged', 'me']], VIEW, false);
  assert.equal(plan.took.get('logged'), 'going');
  assert.equal(plan.enter.size, 0);
  assert.deepEqual(plan.leave, []);
  // It's as wide as it is: only its height on the page is followed.
  assert.deepEqual(plan.glide.get('logged'), { x: 0, y: 20 });
});

test('the reply lands where the dots were, and two sent messages keep their order', () => {
  const took = takeovers([['s1', 'sending'], ['s2', 'queued'], ['dots', 'typing']], [['m1', 'me'], ['m2', 'me'], ['r', 'pet']]);
  assert.deepEqual([...took], [['m1', 's1'], ['m2', 's2'], ['r', 'dots']]);
  const plan = talkPlan(new Map([['dots', spot('typing', 500)]]), new Map([['r', spot('pet', 500, 200)]]), [['dots', 'typing']], [['r', 'pet']], VIEW, false);
  assert.equal(plan.enter.get('r'), 'land');
  assert.deepEqual(plan.leave, []);
});

test('what a reply brings under it travels with it', () => {
  const now = new Map([['chips', spot('other', 520)], ['r', spot('pet', 100, 400)], ['above', spot('other', 60)]]);
  const plan = talkPlan(new Map([['dots', spot('typing', 540)]]), now, [['dots', 'typing']], [['above', 'other'], ['r', 'pet'], ['chips', 'other']], VIEW, false);
  assert.deepEqual(plan.glide.get('r'), { x: 0, y: 440 });
  assert.deepEqual(plan.glide.get('chips'), { x: 0, y: 440 });
  assert.equal(plan.glide.has('above'), false);
});

test('a message of yours that is already in the log is never taken over', () => {
  assert.equal(takeovers([['old', 'me']], [['new', 'me']]).size, 0);
});

test('nothing out of sight moves, nor anything by more than a screen', () => {
  const was = new Map([['above', spot('pet', -200)], ['far', spot('pet', -700, 800)], ['still', spot('pet', 100)]]);
  const now = new Map([['above', spot('pet', -260)], ['far', spot('pet', 300, 800)], ['still', spot('pet', 100.2)]]);
  assert.equal(talkPlan(was, now, [], [], VIEW, false).glide.size, 0);
});

test('what goes fades where it was, only if it was in sight', () => {
  const was = new Map([['seen', spot('other', 100)], ['hidden', spot('other', -90)]]);
  const plan = talkPlan(was, new Map(), [['seen', 'other'], ['hidden', 'other'], ['unmeasured', 'other']], [], VIEW, false);
  assert.deepEqual(plan.leave, ['seen']);
});

test('the talk follows its end, but a reply longer than the view is read from its start', () => {
  assert.equal(followTo({ end: 900, scroll: 500, landed: null }), 900);
  assert.equal(followTo({ end: 900, scroll: 500, landed: 700 }), 700);
  assert.equal(followTo({ end: 900, scroll: 500, landed: 1000 }), 900);
  // Never back up from where you are.
  assert.equal(followTo({ end: 900, scroll: 800, landed: 700 }), 800);
});

test('only a reply after all that was said has just landed, not older ones brought back', () => {
  const had = new Set(['q', 'a', 'dots']);
  assert.equal(justLanded([['old', 'pet'], ['q', 'me'], ['a', 'pet'], ['dots', 'typing']], had), null);
  assert.equal(justLanded([['old', 'pet'], ['q', 'me'], ['a', 'pet'], ['new', 'pet'], ['newer', 'pet']], had), 'new');
  assert.equal(justLanded([['first', 'pet']], new Set()), 'first');
});

test('the hello goes by the time of day', () => {
  assert.deepEqual([5, 11, 12, 17, 18, 23, 0, 4].map(greeting), ['Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening', 'Good evening', 'Good evening']);
});
