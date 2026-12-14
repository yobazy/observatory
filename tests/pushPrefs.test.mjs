import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefWords, checkInWords, daysKept, daysWords, nowWords, patchOf, quietAt, quietWords, readPushPrefs } from '../src/nebula/pushPrefs.ts';
import { inQuietHours } from '../src/nebula/quiet.ts';

// 2026-12-14 is a Monday.
const at = (day, h, m = 0) => new Date(2026, 11, 14 + day, h, m);

test('an untouched machine has the defaults the serve reads: quiet 22:00 to 08:00, check-ins at noon and five, no brief', () => {
  const p = readPushPrefs({});
  assert.deepEqual(p, {
    quietOn: true,
    quietFrom: '22:00',
    quietTo: '08:00',
    quietDays: [true, true, true, true, true, true, true],
    pushWaiting: true,
    pushStopped: true,
    pushFinished: false,
    checkIns: ['12:00', '17:00'],
    briefOn: false,
    briefAt: '08:30',
  });
  assert.equal(quietWords(p), '22:00 to 08:00');
  assert.equal(nowWords(p), 'Waiting on you, stopped with an error');
  // Kept times come back tidy and in order; malformed ones drop.
  const q = readPushPrefs({ checkIns: ['17:00', '9:05', '25:00', '17:00'], briefOn: true, briefAt: '7:15', quietFrom: 'late' });
  assert.deepEqual(q.checkIns, ['09:05', '17:00']);
  assert.equal(checkInWords(q.checkIns), '09:05 and 17:00');
  assert.equal(briefWords(q), 'At 07:15');
  assert.equal(q.quietFrom, '22:00');
  assert.equal(checkInWords([]), 'None');
});

test('quiet hours run past midnight from the nights they are set for, as the serve reads them', () => {
  const p = readPushPrefs({});
  assert.equal(quietAt(p, at(0, 23)), true);
  assert.equal(quietAt(p, at(1, 7, 59)), true);
  assert.equal(quietAt(p, at(1, 8)), false);
  assert.equal(inQuietHours({ quietHours: false }, at(0, 23)), false);
  // Sunday to Thursday nights: Friday 07:00 is quiet, Saturday 07:00 isn't.
  const week = readPushPrefs({ quietDays: [0, 1, 2, 3, 4] });
  assert.equal(quietAt(week, at(4, 7)), true);
  assert.equal(quietAt(week, at(4, 23)), false);
  assert.equal(quietAt(week, at(5, 7)), false);
  assert.equal(quietAt(week, at(6, 23)), true);
  assert.equal(quietWords(week), '22:00 to 08:00, mon, tue, wed, thu, sun');
  assert.equal(daysWords([false, true, true, true, true, true, false]), 'Weekdays');
  assert.equal(daysWords([true, false, false, false, false, false, true]), 'Weekends');
  assert.equal(quietWords(readPushPrefs({ quietHours: false })), 'Off');
});

test('a change writes its key, and putting back a default removes it so the machine follows the defaults', () => {
  assert.deepEqual(patchOf('briefOn', true), { prefs: { briefOn: true }, removed: [] });
  assert.deepEqual(patchOf('briefOn', false), { prefs: {}, removed: ['briefOn'] });
  assert.deepEqual(patchOf('quietFrom', '23:00'), { prefs: { quietFrom: '23:00' }, removed: [] });
  assert.deepEqual(patchOf('checkIns', ['12:00', '17:00']), { prefs: {}, removed: ['checkIns'] });
  // No check-ins at all is kept as an empty list, not the default.
  assert.deepEqual(patchOf('checkIns', []), { prefs: { checkIns: [] }, removed: [] });
  assert.deepEqual(patchOf('quietDays', daysKept([true, true, true, true, true, true, true])), { prefs: {}, removed: ['quietDays'] });
  assert.deepEqual(patchOf('quietDays', daysKept([true, true, true, true, true, false, false])), { prefs: { quietDays: [0, 1, 2, 3, 4] }, removed: [] });
});
