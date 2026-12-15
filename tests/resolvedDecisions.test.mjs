import test from 'node:test';
import assert from 'node:assert/strict';
import { readResolved, resolvedSince, withResolved } from '../src/nebula/resolvedDecisions.ts';

const H = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 15, 12);
const R = (id, hoursAgo, said = 'A · Ship today') => ({ id, name: `t-${id}`, question: 'Ship it?', said, at: NOW - hoursAgo * H });

test('Resolved holds decisions answered in the last 24 h, newest first', () => {
  const list = [R('a', 30), R('b', 2), R('c', 23.5), R('d', 0.1)];
  assert.deepEqual(resolvedSince(list, NOW).map((r) => r.id), ['d', 'b', 'c']);
});

test('an answer recorded goes first and drops what is over a day old', () => {
  const list = withResolved([R('b', 2), R('a', 25)], R('c', 0), NOW);
  assert.deepEqual(list.map((r) => r.id), ['c', 'b']);
});

test('the same answer recorded twice in a moment is kept once; a second decision on the thread is kept', () => {
  let list = withResolved([], R('a', 0), NOW);
  list = withResolved(list, { ...R('a', 0), at: NOW + 1000 }, NOW + 1000);
  assert.equal(list.length, 1);
  list = withResolved(list, { ...R('a', 0, 'B · Monday'), at: NOW + 2000 }, NOW + 2000);
  assert.deepEqual(list.map((r) => r.said), ['B · Monday', 'A · Ship today']);
});

test('saved answers read back, and a broken entry is left out', () => {
  const saved = JSON.stringify([R('a', 1), { id: 'b', at: 'soon' }, null]);
  assert.deepEqual(readResolved(saved), [R('a', 1)]);
  assert.deepEqual(readResolved('{'), []);
  assert.deepEqual(readResolved(null), []);
});
