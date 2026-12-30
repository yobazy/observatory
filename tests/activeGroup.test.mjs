import test from 'node:test';
import assert from 'node:assert/strict';
import { activeOrder, allMarks, byWorkspace, moveMark } from '../src/nebula/activeGroup.ts';

test('a new mark joins at the end, so the rows above it stay put', () => {
  assert.deepEqual(activeOrder(['new', 'b', 'a', 'unmarked'], { a: 10, b: 20, new: 30 }), ['a', 'b', 'new']);
});

test('dragging a row moves it alone, and marks off screen keep theirs', () => {
  const marks = { a: 10, onPc: 15, b: 20, c: 30 };
  const up = moveMark(marks, ['a', 'b', 'c'], 'c', 0);
  assert.deepEqual(up, { c: 10, onPc: 15, a: 20, b: 30 });
  assert.deepEqual(activeOrder(['a', 'b', 'c'], moveMark(marks, ['a', 'b', 'c'], 'a', 2)), ['b', 'c', 'a']);
});

test('rows marked in the same instant still come apart when dragged', () => {
  const moved = moveMark({ a: 10, b: 10, c: 10 }, ['a', 'b', 'c'], 'c', 0);
  assert.deepEqual(activeOrder(['a', 'b', 'c'], moved), ['c', 'a', 'b']);
});

test('a row whose mark was cleared mid-drag stays cleared', () => {
  assert.deepEqual(moveMark({ a: 10 }, ['a', 'gone'], 'gone', 0), { a: 10 });
});

test('a workspace under way is a row, and a marked thread in it has none until it leaves', () => {
  const ws = (id, active) => ({ id, name: id, machine: null, repo: '/r', threads: [], plan: [], at: 1, ...(active && { active }) });
  const inside = (t) => ({ a: 'w1', b: 'w2' })[t];
  const marks = { a: 10, b: 20, c: 30 };
  assert.deepEqual(allMarks(marks, [ws('w1', 25), ws('w2')], inside), { b: 20, c: 30, w1: 25 });
  assert.deepEqual(allMarks(marks, [ws('w1'), ws('w2')], inside), marks);
});

test('threads of one workspace stand together where its first one is, and the ones in none go last', () => {
  const inside = { a: 'shop', c: 'film', d: 'shop' };
  assert.deepEqual(byWorkspace(['a', 'b', 'c', 'd'], (id) => inside[id]), [
    { workspace: 'shop', ids: ['a', 'd'] },
    { workspace: 'film', ids: ['c'] },
    { workspace: null, ids: ['b'] },
  ]);
  assert.deepEqual(byWorkspace([], () => undefined), []);
});
