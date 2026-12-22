import test from 'node:test';
import assert from 'node:assert/strict';
import { stepIn, stepLabel } from '../src/nebula/decisionStep.ts';

const at = (keys, want, was = 0) => {
  const s = stepIn(keys, want, was);
  return { label: stepLabel(s), key: s.key, prev: s.prev, next: s.next };
};

test('given 3 decisions, › steps 1 to 2 to 3 and greys out at the end', () => {
  const keys = ['a', 'b', 'c'];
  assert.deepEqual(at(keys, 'a'), { label: '1 of 3', key: 'a', prev: null, next: 'b' });
  assert.deepEqual(at(keys, 'b', 0), { label: '2 of 3', key: 'b', prev: 'a', next: 'c' });
  assert.deepEqual(at(keys, 'c', 1), { label: '3 of 3', key: 'c', prev: 'b', next: null });
});

test('sending the 2nd of 3 opens the one that took its place, as 2 of 2', () => {
  // b went: the list no longer holds it, and it stood at 1.
  assert.deepEqual(at(['a', 'c'], 'b', 1), { label: '2 of 2', key: 'c', prev: 'a', next: null });
});

test('sending the last opens the one before it', () => {
  assert.deepEqual(at(['a', 'b'], 'c', 2), { label: '2 of 2', key: 'b', prev: 'a', next: null });
});

test('with nothing moved to yet, the first is open', () => {
  assert.deepEqual(at(['a', 'b'], null, 0), { label: '1 of 2', key: 'a', prev: null, next: 'b' });
});

test('the steps follow the order the list shows, not the order the cards came in', () => {
  // A card put off with Later moves to the end of the list.
  assert.deepEqual(at(['b', 'c', 'a'], 'a', 0), { label: '3 of 3', key: 'a', prev: 'c', next: null });
});

test('sending the last open card goes to another open one, not to one put off with Later', () => {
  // a and b are open, z is put off; c went from after b.
  assert.equal(stepIn(['a', 'b', 'z'], 'c', 2, 2).key, 'b');
  // Going to the one put off still opens it, and so does having nothing else.
  assert.equal(stepIn(['a', 'b', 'z'], 'z', 1, 2).key, 'z');
  assert.equal(stepIn(['z'], 'c', 2, 0).key, 'z');
});

test('an empty list has no open card and nowhere to step', () => {
  assert.deepEqual(stepIn([], 'a', 3), { key: null, at: -1, of: 0, prev: null, next: null });
});
