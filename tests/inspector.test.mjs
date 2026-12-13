import test from 'node:test';
import assert from 'node:assert/strict';
import { fitInspector, readInspector, unseenCount, writeInspector } from '../src/nebula/inspector.ts';

const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};

test('each window keeps its own open state, width and tab', () => {
  const s = memory();
  writeInspector(s, 'main', { open: true, width: 410, tab: 'pr' });
  writeInspector(s, 'second', { open: false, width: 260, tab: 'files' });
  assert.deepEqual(readInspector(s, 'main'), { open: true, width: 410, tab: 'pr' });
  assert.deepEqual(readInspector(s, 'second'), { open: false, width: 260, tab: 'files' });
});

test('a window with nothing saved starts closed at 320px on Changes', () => {
  assert.deepEqual(readInspector(memory(), 'main'), { open: false, width: 320, tab: 'changes' });
  assert.deepEqual(readInspector(undefined, 'main'), { open: false, width: 320, tab: 'changes' });
});

test('garbled or partial prefs fall back field by field', () => {
  const s = memory({
    'observatory.inspector.a': '{not json',
    'observatory.inspector.b': JSON.stringify({ open: 'yes', width: 90, tab: 'terminal' }),
    'observatory.inspector.c': JSON.stringify({ open: true }),
  });
  assert.deepEqual(readInspector(s, 'a'), { open: false, width: 320, tab: 'changes' });
  assert.deepEqual(readInspector(s, 'b'), { open: false, width: 240, tab: 'changes' });
  assert.deepEqual(readInspector(s, 'c'), { open: true, width: 320, tab: 'changes' });
});

test('storage that throws on write is ignored', () => {
  const s = { setItem: () => { throw new Error('quota'); } };
  assert.doesNotThrow(() => writeInspector(s, 'main', { open: true, width: 320, tab: 'changes' }));
});

test('beside the conversation it runs from 240px to half the window', () => {
  assert.deepEqual(fitInspector(320, 1200, 1440), { width: 320, overlay: false, max: 720 });
  assert.deepEqual(fitInspector(100, 1200, 1440), { width: 240, overlay: false, max: 720 });
  assert.deepEqual(fitInspector(900, 1200, 1440), { width: 720, overlay: false, max: 720 });
});

test('it always leaves the conversation 360px', () => {
  // A 1100px window with 500px of list columns: a 600px pane.
  assert.deepEqual(fitInspector(320, 600, 1100), { width: 240, overlay: false, max: 240 });
  assert.deepEqual(fitInspector(320, 680, 1100), { width: 320, overlay: false, max: 320 });
});

test('in a window under 1000px it lies over the conversation', () => {
  assert.deepEqual(fitInspector(320, 860, 900), { width: 320, overlay: true, max: 450 });
});

test('a pane too narrow for both lies over the conversation, inside the pane', () => {
  assert.deepEqual(fitInspector(320, 560, 1200), { width: 320, overlay: true, max: 512 });
  assert.deepEqual(fitInspector(320, 200, 1200), { width: 200, overlay: true, max: 200 });
});

const changes = (extra = {}) => ({ head: 'a1', files: 0, insertions: 0, deletions: 0, commits: 0, ...extra });

test('a finished turn that changed files counts the files changed', () => {
  assert.equal(unseenCount(changes(), changes({ files: 3, insertions: 20 }), true), 3);
});

test('no count while the turn is still running', () => {
  assert.equal(unseenCount(changes(), changes({ files: 3, insertions: 20 }), false), 0);
});

test('no count when nothing changed since it was seen, or nothing was seen yet', () => {
  assert.equal(unseenCount(changes({ files: 2 }), changes({ files: 2 }), true), 0);
  assert.equal(unseenCount(undefined, changes({ files: 2 }), true), 0);
});

test('a turn that committed its work counts the commits it added', () => {
  assert.equal(unseenCount(changes({ commits: 1 }), changes({ head: 'b2', commits: 3 }), true), 2);
  // The main checkout has no commit count: a new head is one.
  assert.equal(unseenCount(changes({ commits: null }), changes({ head: 'b2', commits: null }), true), 1);
});

test('throwing changes away leaves no count', () => {
  assert.equal(unseenCount(changes({ files: 4, insertions: 9 }), changes(), true), 0);
});
