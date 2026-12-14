import test from 'node:test';
import assert from 'node:assert/strict';
import { stackNotice } from '../src/nebula/toasts.ts';

const undo = { label: 'Undo', run: () => {} };
const texts = (stack) => stack.map((t) => `${t.text}${t.leaving ? ' (leaving)' : ''}`);

test('a new notice goes on top and the older ones stay behind it', () => {
  let s = stackNotice([], 'Added observatory', null);
  s = stackNotice(s, 'Stopped Ada', null);
  assert.deepEqual(texts(s), ['Added observatory', 'Stopped Ada']);
});

test('past three standing, the oldest leaves', () => {
  let s = [];
  for (const t of ['one', 'two', 'three', 'four']) s = stackNotice(s, t, null);
  assert.deepEqual(texts(s), ['one (leaving)', 'two', 'three', 'four']);
});

test('the notice going takes the whole stack with it', () => {
  let s = stackNotice([], 'one', null);
  s = stackNotice(s, 'two', undo);
  s = stackNotice(s, null, null);
  assert.deepEqual(texts(s), ['one (leaving)', 'two (leaving)']);
});

test('the same notice again is the same toast, not another', () => {
  let s = stackNotice([], 'Terminal text 14 pt', null);
  const again = stackNotice(s, 'Terminal text 14 pt', null);
  assert.equal(again, s);
  // The same words with an action are a new one: the Undo is new.
  assert.equal(stackNotice(s, 'Terminal text 14 pt', undo).length, 2);
});

test('each toast keeps its own id, so a leaving one can be found and dropped', () => {
  let s = stackNotice([], 'one', null);
  s = stackNotice(s, 'two', null);
  assert.notEqual(s[0].id, s[1].id);
  assert.deepEqual(stackNotice(s, 'two', null).map((t) => t.id), s.map((t) => t.id));
});
