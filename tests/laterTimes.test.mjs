// Putting a decision off until a time (laterTimes.ts), at fixed times.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backWhen, isBack, isOff, laterChoices, nextBack, readPutOffs, untilMs, splitOff } from '../src/nebula/laterTimes.ts';

const at = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi);
const off = (until, over = {}) => ({ until, at: 1, name: 'Cart', ...over });

test('the times to pick are the clock’s own', () => {
  // A Friday morning.
  assert.deepEqual(laterChoices(at(2026, 12, 25, 10, 20)), [
    { label: 'In an hour', until: '2026-12-25T11:20' },
    { label: 'This evening, 6 PM', until: '2026-12-25T18:00' },
    { label: 'Tomorrow, 9 AM', until: '2026-12-26T09:00' },
    { label: 'Monday, 9 AM', until: '2026-12-28T09:00' },
  ]);
});

test('this evening goes once it is evening, and Monday when tomorrow is Monday', () => {
  assert.deepEqual(laterChoices(at(2026, 12, 27, 17)).map((c) => c.label), ['In an hour', 'Tomorrow, 9 AM']);
});

test('on a Monday, Monday is the next one', () => {
  assert.equal(laterChoices(at(2026, 12, 28, 8)).at(-1).until, '2027-01-04T09:00');
});

test('it is off until its minute, and back from then on', () => {
  const p = off('2026-12-25T15:00');
  const then = at(2026, 12, 25, 15).getTime();
  assert.deepEqual([isOff(p, then - 1), isBack(p, then - 1)], [true, false]);
  assert.deepEqual([isOff(p, then), isBack(p, then)], [false, true]);
  assert.deepEqual([isOff(undefined, then), isBack(undefined, then)], [false, false]);
});

test('when it is back is said the way you would say it', () => {
  const now = at(2026, 12, 25, 23, 50);
  const say = (until) => backWhen(until, now).replace(/\s/g, ' ');
  assert.equal(say('2026-12-25T23:55'), 'at 11:55 PM');
  assert.equal(say('2026-12-26T00:05'), 'tomorrow at 12:05 AM');
  assert.equal(say('2026-12-28T09:00'), 'Monday at 9:00 AM');
  assert.equal(say('2027-01-04T09:00'), 'Jan 4 at 9:00 AM');
});

test('the next one back is the soonest still to come', () => {
  const now = at(2026, 12, 25, 12).getTime();
  assert.equal(nextBack({ a: off('2026-12-25T11:00'), b: off('2026-12-27T09:00'), c: off('2026-12-26T09:00') }, now), untilMs('2026-12-26T09:00'));
  assert.equal(nextBack({ a: off('2026-12-25T11:00') }, now), null);
});

test('after a restart, one that came due meanwhile is still known, and a broken or month-old record is not', () => {
  const now = at(2026, 12, 25, 12).getTime();
  const due = off('2026-12-24T09:00');
  assert.deepEqual(readPutOffs(JSON.stringify({ due, old: off('2026-11-01T09:00'), bad: { until: 5 }, never: off('soon') }), now), { due });
  for (const raw of [null, '', '{', '[]', 'null']) assert.deepEqual(readPutOffs(raw, now), {});
});

test('the counts leave out what is put off, and have it again once its time comes', () => {
  const at = new Date(2026, 11, 25, 9, 0).getTime();
  const all = { 'a:1': { until: '2026-12-25T10:00', at, name: 'One' } };
  const list = ['a:1', 'b:2'];
  assert.deepEqual(splitOff(list, (k) => k, all, at), { now: ['b:2'], off: ['a:1'] });
  assert.deepEqual(splitOff(list, (k) => k, all, at + 3_600_000), { now: ['a:1', 'b:2'], off: [] });
});
