import test from 'node:test';
import assert from 'node:assert/strict';
import { movedText, outcomeText, readWeek, targetText, unseen, valueText, weekLines, weekTask } from '../src/nebula/week.ts';

const line = (id, moved, more = {}) => ({ id, what: `What ${id}`, unit: 'time', value: 33_000_000, before: 2_000_000, cases: 28, moved, ...more });
const s = (more = {}) => ({ id: 'a', title: 'Merge what passed', why: 'It waits.', gain: 'Hours.', which: { id: 'sat', agent: null }, was: 33_000_000, cases: 28, evidence: [{ id: 's1', kind: 'signal', text: 'It went up' }, { id: 'me1', kind: 'message', text: 'my own words' }, { id: 'mo1', kind: 'moment', text: 'my note' }], change: null, chose: null, ...more });
const review = (more = {}) => ({ at: Date.parse('2026-12-21T07:00:00Z'), end: 'read', say: '', read: { tasks: 28, events: 9, moments: 0, messages: 0 }, suggestions: [s()], seen: false, ...more });
const week = (more = {}) => ({ at: 0, lines: [], settings: { on: true, talk: false, projects: [] }, projects: [], running: false, reviews: [review()], ...more });

test('a number reads by its kind and says how it moved', () => {
  assert.equal(valueText('time', 33_000_000), '9h 10m');
  assert.equal(valueText('share', 0.428), '43%');
  assert.equal(valueText('perDay', 5.86), '5.9 a day');
  assert.equal(movedText(line('sat', 'worse')), 'worse, 33m 20s the week before');
  assert.match(movedText(line('sat', 'tooFew')), /too few to tell/);
  assert.equal(movedText(line('sat', 'tooFew', { before: null })), 'nothing to compare with yet');
});

test('what moved comes first, worst first, and what never happened stays out', () => {
  const lines = [line('a', 'same'), line('b', 'better'), line('c', 'worse'), line('d', 'same', { value: 0, before: 0 })];
  assert.deepEqual(weekLines(lines).map((l) => l.id), ['c', 'b', 'a']);
});

test('a week with nothing to fix says so', () => {
  assert.match(outcomeText(review({ end: 'quiet', suggestions: [] })), /^Nothing worth fixing/);
  assert.match(outcomeText(review({ end: 'tooLittle', suggestions: [] })), /^Too little/);
  assert.equal(outcomeText(review()), 'One thing worth fixing');
});

test('only a review with something still to answer is told of, and only while it is on', () => {
  assert.ok(unseen(week()));
  assert.equal(unseen(week({ reviews: [review({ seen: true })] })), null);
  assert.equal(unseen(week({ reviews: [review({ suggestions: [] })] })), null);
  assert.equal(unseen(week({ settings: { on: false, talk: false, projects: [] } })), null);
  assert.equal(readWeek({ error: 'x' }), null);
});

test('the task it starts has the numbers, and nothing you wrote', () => {
  const t = weekTask(s({ which: { id: 'sat', agent: 'codex' } }), { lines: [line('sat', 'worse')] });
  assert.match(t, /What sat, Codex's tasks: 9h 10m that week/);
  assert.match(t, /- It went up/);
  assert.doesNotMatch(t, /my own words|my note/);
  assert.match(t, /don't copy its words/);
  const c = weekTask(s({ change: { file: '/r/a/CLAUDE.md', old: 'x', new: 'y', project: '/r/a', applied: null } }), { lines: [] });
  assert.doesNotMatch(weekTask(s({ evidence: [] }), { lines: [] }), /in private/);
  assert.match(weekTask(s({ evidence: [], own: true }), { lines: [] }), /in private: don't copy/);
  assert.match(c, /change to a\/CLAUDE\.md[\s\S]*> x[\s\S]*> y/);
  // Known by name on a week it had no cases in.
  assert.equal(targetText(s(), { lines: [], names: { sat: { what: 'Finished work waiting', unit: 'time' } } }), 'Finished work waiting: 9h 10m that week');
});
