import test from 'node:test';
import assert from 'node:assert/strict';
import { keepReading, parseReading, placeLeft } from '../src/nebula/readingPosition.ts';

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

test('a jump keeps the place it took you from, through more jumps and what came in since', () => {
  const kept = { n: 20, offset: 40, last: 60 };
  assert.deepEqual(placeLeft(null, { n: 20, offset: 40 }, 60, true), kept);
  // On along the outline, without reading: still the first place.
  assert.deepEqual(placeLeft(kept, { n: 5, offset: 0 }, 61, false), kept);
  // Scrolled about in a reply that came in after: still the first place.
  assert.deepEqual(placeLeft(kept, { n: 62, offset: 10 }, 63, true), kept);
  // Read on somewhere older: that's your place now.
  assert.deepEqual(placeLeft(kept, { n: 8, offset: 3 }, 63, true), { n: 8, offset: 3, last: 63 });
});
