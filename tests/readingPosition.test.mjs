import test from 'node:test';
import assert from 'node:assert/strict';
import { keepReading, parseReading } from '../src/nebula/readingPosition.ts';

test('a bookmark replaces the same thread’s and goes last', () => {
  const all = [['a', { n: 1, offset: 0 }], ['b', { n: 4, offset: 12 }]];
  assert.deepEqual(keepReading(all, 'a', { n: 9, offset: 30 }), [['b', { n: 4, offset: 12 }], ['a', { n: 9, offset: 30 }]]);
});

test('following the end drops the bookmark, so it opens at the end', () => {
  const all = [['a', { n: 1, offset: 0 }], ['b', { n: 4, offset: 12 }]];
  assert.deepEqual(keepReading(all, 'a', null), [['b', { n: 4, offset: 12 }]]);
});

test('only the newest threads are kept', () => {
  let all = [];
  for (let i = 0; i < 5; i++) all = keepReading(all, `t${i}`, { n: i, offset: 0 }, 3);
  assert.deepEqual(all.map(([k]) => k), ['t2', 't3', 't4']);
});

test('stored bookmarks read back, and broken ones are left out', () => {
  const raw = JSON.stringify([['a', { n: 3, offset: -20 }], ['b', { n: '3', offset: 0 }], ['c'], 7, ['d', { n: 1, offset: null }]]);
  assert.deepEqual(parseReading(raw), [['a', { n: 3, offset: -20 }]]);
  assert.deepEqual(parseReading('{"a":1}'), []);
  assert.deepEqual(parseReading('not json'), []);
  assert.deepEqual(parseReading(null), []);
});
