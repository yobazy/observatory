import test from 'node:test';
import assert from 'node:assert/strict';
import { earlierPage, entrySize, leftAt, missedFrom, readPlan } from '../src/nebula/readmark.ts';

const kinds = ['you', 'claude', 'steps', 'claude', 'you', 'claude', 'you', 'claude', 'you', 'claude'];
const thread = kinds.map((kind, n) => ({ n, kind }));

test('older turns fold, keeping the last two open', () => {
  assert.deepEqual(readPlan(thread, null), { unread: null, foldTo: 6, turns: 2 });
  assert.deepEqual(readPlan(thread, 9), { unread: null, foldTo: 6, turns: 2 });
});

test('what came in since you last read starts a line, and its turn stays open', () => {
  assert.deepEqual(readPlan(thread, 3), { unread: 4, foldTo: 4, turns: 1 });
  // New from the middle of a turn: that whole turn stays open.
  assert.deepEqual(readPlan(thread, 4), { unread: 5, foldTo: 4, turns: 1 });
  assert.deepEqual(readPlan(thread, 7), { unread: 8, foldTo: 6, turns: 2 });
});

test('a short thread folds nothing', () => {
  assert.deepEqual(readPlan(thread.slice(0, 6), null), { unread: null, foldTo: null, turns: 0 });
  assert.deepEqual(readPlan(thread.slice(0, 6), 1).foldTo, null);
});

test('earlier turns come in a page at a time, until none are left', () => {
  assert.deepEqual(earlierPage(thread, 8, 1), { foldTo: 6, turns: 2 });
  assert.deepEqual(earlierPage(thread, 6, 1), { foldTo: 4, turns: 1 });
  assert.deepEqual(earlierPage(thread, 4, 1), { foldTo: null, turns: 0 });
  assert.deepEqual(earlierPage(thread, 8, 8), { foldTo: null, turns: 0 });
});

test('what was said before your first message is the last page', () => {
  const later = thread.slice(1);
  assert.deepEqual(earlierPage(later, 8, 2), { foldTo: 4, turns: 1 });
  assert.deepEqual(earlierPage(later, 4, 1), { foldTo: null, turns: 0 });
});

// Entries with what they said, for growth.
const said = thread.map((e) => ({ ...e, text: 'x'.repeat(10), steps: [] }));

test('the entry you saw last, grown since, is where the new part starts', () => {
  const grown = said.map((e) => (e.n === 9 ? { ...e, text: 'x'.repeat(25) } : e));
  assert.deepEqual(readPlan(grown, 9, 2, 10), { unread: 9, foldTo: 6, turns: 2 });
  // The same size: nothing's new.
  assert.equal(readPlan(said, 9, 2, 10).unread, null);
  // Size not known (kept before sizes were): only later entries count.
  assert.equal(readPlan(grown, 9, 2, null).unread, null);
  assert.equal(readPlan(grown, 7, 2, null).unread, 8);
});

test('a run of steps that went on counts as grown', () => {
  const more = said.map((e) => (e.n === 2 ? { ...e, steps: [{}, {}] } : e));
  assert.equal(entrySize(more[2]), 12);
  assert.equal(readPlan(more, 2, 2, 10).unread, 2);
});

test('away from an open thread: the reply still being written is new from where it was', () => {
  const left = leftAt(said.slice(0, 8));
  assert.deepEqual(left, { n: 7, size: 10 });
  const back = said.map((e) => (e.n === 7 ? { ...e, text: 'x'.repeat(40) } : e));
  assert.equal(missedFrom(back, left), 7);
});

test('away from an open thread: entries that came are new from the first of them', () => {
  assert.equal(missedFrom(said, { n: 7, size: 10 }), 8);
  assert.equal(missedFrom(said, { n: 9, size: 10 }), null);
  assert.equal(missedFrom(said, null), null);
  // What it thought before a reply counts too.
  const thought = said.map((e) => (e.n === 9 ? { ...e, thought: { text: 'hmm', secs: 2 } } : e));
  assert.equal(missedFrom(thought, { n: 9, size: 10 }), 9);
});
