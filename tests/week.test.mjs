import test from 'node:test';
import assert from 'node:assert/strict';
import { againTask, failed, fateText, fixesUnderWay, movedText, outcomeText, readWeek, tallyText, targetText, triesText, unseen, valueText, weekLines, weekNews, weekTask } from '../src/nebula/week.ts';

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
  assert.equal(movedText(line('sat', 'same', { unit: 'perDay', value: 5.2, before: 5.9 })), 'about as before (5.9 a day)');
  // The number beside it says otherwise: the days are too uneven to call it.
  assert.equal(movedText(line('sat', 'same', { unit: 'perDay', value: 8.3, before: 107 })), '107 a day the week before, too uneven to tell');
  assert.equal(movedText(line('sat', 'same', { unit: 'share', value: 0.43, before: 0.4 })), 'about as before (40%)');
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
  assert.match(t, /^Weekly review: a$/m);
  assert.doesNotMatch(weekTask(s({ evidence: [] }), { lines: [] }), /in private/);
  assert.match(weekTask(s({ evidence: [], own: true }), { lines: [] }), /in private: don't copy/);
  assert.match(c, /change to a\/CLAUDE\.md[\s\S]*> x[\s\S]*> y/);
  // Known by name on a week it had no cases in.
  assert.equal(targetText(s(), { lines: [], names: { sat: { what: 'Finished work waiting', unit: 'time' } } }), 'Finished work waiting: 9h 10m that week');
});

const T = Date.parse('2026-12-01T12:00:00Z');
const DAY = 86_400_000;
const names = { lines: [], names: { sat: { what: 'Finished work waiting', unit: 'time' } } };
const check = (moved, more = {}) => ({ at: T + 7 * DAY, weeks: 1, moved, was: 33_000_000, is: 2_000_000, seen: false, ...more });
const picked = (more = {}) => s({ chose: 'picked', shipped: T, ...more });

test('a picked fix says whether it helped, with both numbers', () => {
  const say = (x) => fateText(x, names);
  assert.equal(say(s({ chose: 'rejected' })), 'Not this one');
  assert.equal(say(s({ chose: 'picked' })), 'Picked');
  assert.match(say(picked()), /^In since .*1.*\. Checked on .*10$/);
  assert.equal(say(picked({ check: check('better') })), 'It helped: 9h 10m the week before, 33m 20s the week after');
  assert.match(say(picked({ check: check('same') })), /^It didn't clearly help: /);
  assert.match(say(picked({ check: check('worse', { weeks: 2 }) })), /got worse: 9h 10m 2 weeks before/);
  assert.match(say(picked({ check: check('tooFew') })), /looks again on .*17$/);
  assert.match(say(picked({ check: check('tooFew', { weeks: 4 }) })), /4 weeks to tell/);
  assert.match(fateText(picked(), { ...names, settings: { on: false } }), /once the weekly review is on again/);
  assert.match(say(picked({ which: { id: 'undone', agent: null } })), /Checked on .*22$/);
  assert.deepEqual(triesText(picked({ tries: [check('same')] }), names), ["An earlier try: It didn't clearly help: 9h 10m the week before, 33m 20s the week after"]);
  const undone = picked({ check: check('same'), change: { file: '/a/b', old: '', new: 'x', project: null, applied: T, reverted: T } });
  assert.match(say(undone), /^Undone on/);
  assert.equal(failed(undone), false);
  const t = againTask(picked({ check: check('same') }), names);
  assert.match(t, /didn't help[\s\S]*9h 10m[\s\S]*undoing it[\s\S]*Weekly review: a$/);
});

test('fixes stay in sight until two weeks after they are known, and in the history after', () => {
  const old = review({ suggestions: [picked({ id: 'p', check: check('better') }), s({ id: 'q', chose: 'rejected' }), s({ id: 'w', chose: 'picked' })] });
  const at = (days) => fixesUnderWay(week({ at: T + days * DAY, reviews: [review(), old] })).map((x) => x.id);
  assert.deepEqual(at(8), ['p', 'w']);
  assert.deepEqual(at(30), ['w']);
  assert.equal(tallyText(old), '1 helped, 1 turned down');
});

test('Home tells of a new review first, then of a checked fix until you saw it', () => {
  const old = (seen) => review({ seen: true, suggestions: [picked({ check: check('same', { seen }) })] });
  assert.match(weekNews(week({ reviews: [review(), old(false)] })).title, /^Your week/);
  assert.match(weekNews(week({ reviews: [old(false)] })).title, /didn't help/);
  assert.equal(weekNews(week({ reviews: [old(true)] })), null);
});
