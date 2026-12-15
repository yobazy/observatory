import test from 'node:test';
import assert from 'node:assert/strict';
import { cut, isFolded, moreLabel, readFolds, withFold } from '../src/nebula/group.ts';

test('given 12 items with limit 5, then 5 shown and "Show 7 more"', () => {
  const c = cut(12, 5, false);
  assert.deepEqual(c, { shown: 5, more: 7 });
  assert.equal(moreLabel(c.more), 'Show 7 more');
});

test('Show more shows every row, and a group under its limit has nothing more', () => {
  assert.deepEqual(cut(12, 5, true), { shown: 12, more: 0 });
  assert.deepEqual(cut(3, 5, false), { shown: 3, more: 0 });
  assert.deepEqual(cut(12, undefined, false), { shown: 12, more: 0 });
});

test('a row stepped to past the limit shows, with the rows before it', () => {
  assert.deepEqual(cut(12, 5, false, 7), { shown: 8, more: 4 });
  assert.deepEqual(cut(12, 5, false, 2), { shown: 5, more: 7 });
});

test('a fold you set is remembered per list id, and the rest keep their default', () => {
  const saved = JSON.stringify(withFold(withFold({}, 'decisions.resolved', false), 'threads.active.earlier', true));
  const folds = readFolds(saved);
  assert.equal(isFolded(folds, 'decisions.resolved', true), false);
  assert.equal(isFolded(folds, 'threads.active.earlier', false), true);
  assert.equal(isFolded(folds, 'decisions.open', false), false);
  assert.equal(isFolded(folds, 'decisions.later', true), true);
});

test('remembered folds survive a broken or foreign value', () => {
  assert.deepEqual(readFolds(null), {});
  assert.deepEqual(readFolds('not json'), {});
  assert.deepEqual(readFolds('[true]'), {});
  assert.deepEqual(readFolds('{"a":true,"b":"yes","c":false}'), { a: true, c: false });
});
