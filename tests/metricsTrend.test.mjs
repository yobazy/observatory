// Metrics › Over time (S207): which week a merge falls in, and when it may
// say you're getting more done.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readTrend, verdict, weekCells, weeksOf } from '../src/nebula/metricsTrend.ts';

// Months from 0: Monday 2026-12-28 is this week's; now is the Tuesday.
const at = (month, day, hour = 12) => new Date(2026, month, day, hour).getTime();
const NOW = at(11, 29);
const merge = (t, repo = 'me/shop') => ({ t, repo });
const trend = (merged, tasks = []) => ({ since: at(8, 14, 0), until: NOW, merged, tasks });
/** Full weeks with these counts, the last of them the week of Dec 21. */
const counted = (...counts) => weeksOf(trend([...counts, 1].flatMap((n, i) => Array.from({ length: n }, () => merge(at(11, 28 - 7 * (counts.length - i)))))));

test('a week runs from Monday to Sunday night here, also past a clock change', () => {
  const weeks = weeksOf(trend([merge(at(9, 19, 0)), merge(at(9, 25, 23)), merge(at(9, 26, 0)), merge(at(10, 1, 23)), merge(at(10, 2, 0))]));
  assert.deepEqual(weeks.slice(0, 4).map((w) => [w.start, w.merged]), [
    [at(9, 19, 0), 2],
    [at(9, 26, 0), 2],
    [at(10, 2, 0), 1],
    [at(10, 9, 0), 0],
  ]);
  assert.equal(weeks.length, 11);
  assert.deepEqual(weeks.filter((w) => w.now).map((w) => w.start), [at(11, 28, 0)]);
});

test('one project is counted alone, over the weeks all of them have', () => {
  const t = trend([merge(at(11, 8), 'me/shop'), merge(at(11, 15), 'me/site'), merge(at(11, 15), 'me/site')]);
  assert.deepEqual(weeksOf(t, 'me/site').map((w) => w.merged), [0, 2, 0, 0]);
  assert.deepEqual(weeksOf(t)[1].projects, [{ repo: 'me/site', merged: 2 }]);
});

test('this week never counts for or against you', () => {
  const v = verdict(counted(10, 10, 10, 10, 15, 15, 15, 15));
  assert.deepEqual([v.way, v.title, v.note], ['up', 'Up 50%', '15 merged a week over the last four full weeks, 10 in the four before.']);
  assert.equal(verdict(counted(10, 10, 10, 10, 10, 10, 10, 10)).title, 'About the same');
});

test('down, doubled, and within a tenth read as that', () => {
  assert.deepEqual([verdict(counted(20, 20, 20, 20, 10, 10, 10, 10)).title, verdict(counted(4, 4, 4, 4, 10, 10, 10, 10)).title], ['Down 50%', '2.5 times as many']);
  assert.equal(verdict(counted(10, 10, 10, 10, 11, 11, 11, 11)).way, 'same');
});

test('fewer than eight full weeks says so and gives no number', () => {
  const v = verdict(counted(1, 2, 3, 4, 5, 6, 7));
  assert.deepEqual([v.way, v.note], ['tooFew', 'It compares four full weeks with the four before, so it needs 1 more week.']);
});

test('what a week was not watched for is a dash, not a zero', () => {
  const task = (over) => ({ t: at(11, 22), repo: 'me/shop', leadMs: 60_000, waited: null, failed: null, ...over });
  const [w] = weeksOf(trend([merge(at(11, 22))], [task({ waited: true }), task({ leadMs: 180_000, waited: false }), task({ leadMs: 240_000 })]));
  assert.deepEqual(weekCells(w), { lead: '3m', waited: '50%', failed: '–' });
});

test('an older server or an odd answer is no trend', () => {
  assert.equal(readTrend(null), null);
  assert.equal(readTrend({ error: 'Not found' }), null);
  assert.equal(readTrend({ since: 1, until: 2, merged: [] }), null);
});
