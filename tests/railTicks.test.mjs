import test from 'node:test';
import assert from 'node:assert/strict';
import { railFits, railTicks } from '../src/nebula/railTicks.ts';

test('a thread that fits keeps a tick for every turn', () => {
  assert.deepEqual(railTicks(4, 2, 5), [0, 1, 2, 3]);
  assert.deepEqual(railTicks(5, null, 5), [0, 1, 2, 3, 4]);
  assert.deepEqual(railTicks(0, null, 5), []);
});

test('a longer one is spread evenly and keeps its first and last turn', () => {
  assert.deepEqual(railTicks(100, null, 5), [0, 25, 50, 74, 99]);
});

test('the turn you are reading takes the place of the tick nearest it', () => {
  assert.deepEqual(railTicks(100, 30, 5), [0, 30, 50, 74, 99]);
  assert.deepEqual(railTicks(100, 70, 5), [0, 25, 50, 70, 99]);
});

test('reading next to an end never drops that end', () => {
  assert.deepEqual(railTicks(100, 1, 5), [0, 1, 50, 74, 99]);
  assert.deepEqual(railTicks(100, 98, 5), [0, 25, 50, 98, 99]);
});

test('a turn that already has a tick, or none being read, changes nothing', () => {
  assert.deepEqual(railTicks(100, 50, 5), [0, 25, 50, 74, 99]);
  assert.deepEqual(railTicks(100, 400, 5), [0, 25, 50, 74, 99]);
});

test('a Read view 330px tall fits twenty-one ticks: its 231px of rail is 21 whole ticks, not 20.99', () => {
  assert.equal(railFits(330), 21);
});

test('a very short one still gets three ticks: first, here and last', () => {
  assert.equal(railFits(20), 3);
});
