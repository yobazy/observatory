import test from 'node:test';
import assert from 'node:assert/strict';
import { dayTime, dividerLabel, dividers } from '../src/nebula/chatTime.ts';

// Local times, so the labels don't depend on the machine's time zone.
const at = (d) => d.getTime() / 1000;
// Monday, Dec 14 2026, 9:00 AM.
const now = new Date(2026, 11, 14, 9, 0).getTime();
const min = 60;

test('entries 5 minutes, 40 minutes and two days apart get no divider, Today and the weekday', () => {
  const sat = at(new Date(2026, 11, 12, 17, 54));
  const mon = at(new Date(2026, 11, 14, 0, 22));
  assert.equal(dividerLabel(mon, mon + 5 * min, now, 'en-US', true), null);
  assert.equal(dividerLabel(mon, mon + 40 * min, now, 'en-US', true), 'Today 1:02 AM');
  assert.equal(dividerLabel(sat - 2 * 86_400, sat, now, 'en-US', true), 'Saturday 5:54 PM');
});

test('a new day earns a divider even when less than 30 minutes passed', () => {
  const late = at(new Date(2026, 11, 13, 23, 55));
  assert.equal(dividerLabel(late, late + 10 * min, now, 'en-US', true), 'Today 12:05 AM');
  assert.equal(dividerLabel(late - 10 * min, late, now, 'en-US', true), null);
});

test('exactly 30 minutes is enough for a divider', () => {
  const t = at(new Date(2026, 11, 14, 8, 0));
  assert.equal(dividerLabel(t, t + 30 * min, now, 'en-US', true), 'Today 8:30 AM');
  assert.equal(dividerLabel(t, t + 29 * min, now, 'en-US', true), null);
});

test('the first message says when, and one with no time gets nothing', () => {
  assert.equal(dividerLabel(null, at(new Date(2026, 11, 13, 22, 28)), now, 'en-US', true), 'Yesterday 10:28 PM');
  assert.equal(dividerLabel(null, 0, now, 'en-US', true), null);
});

test('a week or more back reads as a date, with the year when it is another one', () => {
  assert.equal(dayTime(at(new Date(2026, 11, 8, 17, 54)), now, 'en-US', true), 'Tuesday 5:54 PM', 'six days back is still a weekday');
  assert.equal(dayTime(at(new Date(2026, 11, 7, 17, 54)), now, 'en-US', true), 'Dec 7, 5:54 PM');
  assert.equal(dayTime(at(new Date(2025, 11, 3, 17, 54)), now, 'en-US', true), 'Dec 3, 2025, 5:54 PM');
});

test('the clock follows the 24-hour setting', () => {
  assert.equal(dayTime(at(new Date(2026, 11, 13, 22, 28)), now, 'en-US', false), 'Yesterday 22:28');
  assert.equal(dayTime(at(new Date(2026, 11, 14, 0, 22)), now, 'en-GB'), 'Today 00:22', "the locale's own clock when unsaid");
});

test('dividers in a run are measured from the message before, skipping ones with no time', () => {
  const t = at(new Date(2026, 11, 14, 8, 0));
  const got = dividers(
    [
      { key: 1, at: t },
      { key: 2, at: t + 5 * min },
      { key: 3, at: 0 },
      { key: 4, at: t + 20 * min },
      { key: 5, at: t + 55 * min },
    ],
    now,
    'en-US',
    true,
  );
  assert.deepEqual([...got], [
    [1, 'Today 8:00 AM'],
    [5, 'Today 8:55 AM'],
  ]);
});
