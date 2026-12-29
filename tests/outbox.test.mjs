import test from 'node:test';
import assert from 'node:assert/strict';
import { landedAt, letGoStale, notTaken, outboxOf, putOutbox } from '../src/nebula/outbox.ts';

const AT = 1_797_911_155_931;
const steered = (over = {}) => ({ text: 'Clear it out', after: 4, at: AT, sent: true, working: true, ...over });

test('a steered message is still on its way when you come back to a working thread, however long the step takes', () => {
  putOutbox('a:s1', steered());
  letGoStale('a:s1', true, AT + 20 * 60_000);
  assert.equal(outboxOf('a:s1')?.text, 'Clear it out');
  assert.equal(outboxOf('a:s2'), null, 'not on the thread\'s next session');
});

test('one that never landed is let go once the thread has stopped, after the log has had time to catch up', () => {
  putOutbox('b:s1', steered());
  letGoStale('b:s1', false, AT + 10_000);
  assert.equal(outboxOf('b:s1')?.at, AT);
  letGoStale('b:s1', false, AT + 31_000);
  assert.equal(outboxOf('b:s1'), null);
});

test('it lands at your first message after it went, not at the agent\'s words or an earlier one of yours', () => {
  const entries = [{ n: 0, kind: 'you' }, { n: 4, kind: 'claude' }, { n: 5, kind: 'steps' }];
  assert.equal(landedAt(steered(), entries), undefined);
  assert.equal(landedAt(steered(), [...entries, { n: 6, kind: 'you' }, { n: 7, kind: 'you' }]), 6);
});

test('one the thread never started on is said to be stuck, not on its way', () => {
  const o = { text: 'hi', after: 3, at: 1_000, sent: true, working: false };
  assert.equal(notTaken(o, 'finished', 20_000), false);
  assert.equal(notTaken(o, 'finished', 32_000), true);
  assert.equal(notTaken(o, 'running', 32_000), false);
  assert.equal(notTaken({ ...o, sent: false }, 'finished', 32_000), false);
  assert.equal(notTaken({ ...o, working: true }, 'finished', 32_000), false);
});
