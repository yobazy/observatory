import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_COL, colFloors, resized } from '../src/nebula/tablecols.ts';

test('dragging an edge changes only that column', () => {
  assert.deepEqual(resized([60, 200, 80], 1, 45), [60, 245, 80]);
  assert.deepEqual(resized([60, 200, 80], 0, -10), [50, 200, 80]);
});

test('a column never drags narrower than the minimum', () => {
  assert.deepEqual(resized([60, 200], 0, -500), [MIN_COL, 200]);
});

test('widths stay whole pixels', () => {
  assert.deepEqual(resized([60.4, 99.6], 1, 0.3), [60.4, 100]);
});

test('a column of sentences keeps room to read; short cells and lone long words size themselves', () => {
  const rows = [
    ['1', 'src/cart/sync.ts', 'Apply updates one at a time, in sequence order', 'None found'],
    ['2', 'src/components/CartBadge.tsx', 'Read the total from the cart store', '—'],
  ];
  assert.deepEqual(colFloors(rows), [0, 0, 12, 0]);
});

test('a short phrase is not a sentence, however many cells have one', () => {
  assert.deepEqual(colFloors([['npm test', 'Builds and tests'], ['npm run lint', 'Checks the style']]), [0, 0]);
});

test('one sentence in a column is enough, and a ragged row counts for the columns it has', () => {
  assert.deepEqual(colFloors([['a'], ['b', 'a slow update holds up the ones behind it']]), [0, 12]);
  assert.deepEqual(colFloors([]), []);
});
