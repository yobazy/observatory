// The panel that shows another thread's prompt over the one you're in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askUp, promptId } from '../src/nebula/waitingPanel.ts';

const a = (id, at) => ({ id, status_changed_at: at });
const none = new Set();
const ids = ({ now, next }) => [now?.id ?? null, next.map((x) => x.id)];

test('the prompt being read stays up when another comes in ahead of it', () => {
  assert.deepEqual(ids(askUp([a('one', 1), a('two', 2)], none, none, null)), ['one', ['two']]);
  assert.deepEqual(ids(askUp([a('urgent', 9), a('one', 1), a('two', 2)], none, none, 'one:1')), ['one', ['urgent', 'two']]);
});

test('once answered, the next one comes up', () => {
  assert.deepEqual(ids(askUp([a('two', 2)], none, none, 'one:1')), ['two', []]);
  assert.deepEqual(ids(askUp([], none, none, 'two:2')), [null, []]);
});

test('a thread on screen shows its own prompt, not one here too', () => {
  assert.deepEqual(ids(askUp([a('open', 1), a('two', 2)], new Set(['open']), none, 'open:1')), ['two', []]);
});

test('one put aside stays away until its thread asks something else', () => {
  const aside = new Set([promptId(a('one', 1))]);
  assert.deepEqual(ids(askUp([a('one', 1)], none, aside, null)), [null, []]);
  assert.deepEqual(ids(askUp([a('one', 5)], none, aside, null)), ['one', []]);
});
