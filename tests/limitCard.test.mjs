import test from 'node:test';
import assert from 'node:assert/strict';
import { autoFor, canContinue, continueAt, continuesLine, limitStop, limitTitle, offersAnother, offersContinue, resetOf, when } from '../src/nebula/limitCard.ts';
import { due } from '../src/nebula/queuegate.ts';

// Local times, so the words don't depend on the machine's zone.
const NOON = new Date(2026, 11, 14, 12, 0).getTime(); // a Monday
const AT_3PM = new Date(2026, 11, 14, 15, 0).getTime();

test('the reset reads as a time today, a weekday this week, a date past that', () => {
  assert.equal(when(AT_3PM, NOON), 'at 3:00 PM');
  assert.equal(when(new Date(2026, 11, 15, 9, 5).getTime(), NOON), 'Tue 9:05 AM');
  assert.equal(when(new Date(2026, 11, 21, 15, 0).getTime(), NOON), 'Dec 21, 3:00 PM');
});

test('the card says when the limit resets, or that it has', () => {
  assert.equal(limitTitle(AT_3PM, NOON), 'Limit reached. Resets at 3:00 PM');
  assert.equal(limitTitle(new Date(2026, 11, 15, 15, 0).getTime(), NOON), 'Limit reached. Resets Tue 3:00 PM');
  assert.equal(limitTitle(null, NOON), 'Limit reached.', 'a line that says no time');
  assert.equal(limitTitle(null, NOON, true), 'Limit reached. Reset time not known.', "the machine doesn't know either");
  assert.equal(limitTitle(AT_3PM, AT_3PM + 1), 'The limit has reset.');
});

test('Continue goes once the reset has passed, or at once when nobody knows it', () => {
  assert.equal(canContinue(AT_3PM, NOON), false);
  assert.equal(canContinue(AT_3PM, AT_3PM), true);
  assert.equal(canContinue(null, NOON), true);
  assert.equal(continueAt(AT_3PM), AT_3PM + 60_000, 'a minute past it');
  assert.equal(continuesLine(AT_3PM + 60_000, NOON, false), 'Continues at 3:01 PM');
  assert.equal(continuesLine(AT_3PM + 60_000, NOON, true), 'Continues by itself at 3:01 PM');
  assert.equal(continuesLine(AT_3PM, AT_3PM + 1, false), 'Continuing now…');
});

test("the limit is the log's last word, else what the screen showed, with its reset read from the line", () => {
  const stop = limitStop({ text: 'You’ve hit your session limit · resets 3pm', at: NOON }, null);
  assert.deepEqual(stop, { text: 'You’ve hit your session limit · resets 3pm', at: NOON, resetAt: AT_3PM });
  assert.equal(limitStop({ text: `Claude AI usage limit reached|${AT_3PM / 1000}`, at: NOON }, null).resetAt, AT_3PM);
  assert.equal(limitStop(null, { text: "You've hit your usage limit. Try again in 2 hours.", at: NOON }).resetAt, NOON + 7_200_000);
  assert.equal(limitStop({ text: 'Usage limit reached', at: NOON }, null).resetAt, null);
  assert.equal(limitStop(null, null), null);
});

test("the machine's auto-continue counts only for this stop, until it's sent", () => {
  const stop = { text: 'limit', at: NOON, resetAt: AT_3PM };
  const auto = { stopAt: NOON + 2_000, text: 'limit', resetAt: AT_3PM, at: AT_3PM + 60_000, state: 'scheduled' };
  assert.equal(autoFor(stop, auto), auto);
  assert.equal(autoFor(stop, { ...auto, state: 'sent' }), null);
  assert.equal(autoFor(stop, { ...auto, stopAt: NOON - 86_400_000 }), null, "yesterday's stop");
  assert.equal(autoFor(stop, null), null);
});

test("a line with no time shows the plan's reset once the machine knows it, and its own time first", () => {
  const stop = { text: 'Usage limit reached', at: NOON, resetAt: null };
  const auto = { stopAt: NOON, text: 'Usage limit reached', resetAt: AT_3PM, at: AT_3PM + 60_000, state: 'scheduled' };
  assert.equal(resetOf(stop, auto), AT_3PM);
  assert.equal(resetOf(stop, { ...auto, resetAt: 0, at: 0, state: 'unknown' }), null);
  assert.equal(resetOf(stop, null), null);
  assert.equal(resetOf({ ...stop, resetAt: NOON + 60_000 }, auto), NOON + 60_000);
});

test("a stop read off the screen is the machine's when the line is, whenever this app first saw it", () => {
  const stop = { text: 'Usage limit reached', at: NOON, resetAt: null };
  const auto = { stopAt: NOON - 3 * 3_600_000, text: 'Usage limit reached', resetAt: AT_3PM, at: AT_3PM + 60_000, state: 'scheduled' };
  assert.equal(autoFor(stop, auto, true), auto);
  assert.equal(autoFor(stop, { ...auto, text: 'Another line' }, true), null);
  const whole = { ...auto, text: 'Usage limit reached. Visit the settings or try again later.' };
  assert.equal(autoFor(stop, whole, true), whole, "the log's whole message, of which the screen shows the first row");
  assert.equal(autoFor(stop, auto), null, 'one from the log has its own time');
});

test('a continue queued for the reset waits for it, and a plain queued prompt never does', () => {
  const at = continueAt(AT_3PM);
  assert.equal(due({ notBefore: at }, NOON), false);
  assert.equal(due({ notBefore: at }, at - 1), false);
  assert.equal(due({ notBefore: at }, at), true);
  assert.equal(due({}, NOON), true);
});

test('Continue after a stopped turn shows only while nothing has followed it', () => {
  const base = { lastKind: 'stopped', draft: '', sending: false, queued: 0, working: false };
  assert.equal(offersContinue(base), true);
  assert.equal(offersContinue({ ...base, lastKind: 'claude' }), false);
  assert.equal(offersContinue({ ...base, draft: 'wait' }), false, 'you started typing');
  assert.equal(offersContinue({ ...base, draft: '  ' }), true);
  assert.equal(offersContinue({ ...base, sending: true }), false);
  assert.equal(offersContinue({ ...base, queued: 1 }), false);
  assert.equal(offersContinue({ ...base, working: true }), false);
});

test('the card offers another agent until a known reset has passed, and always when the line gives none', () => {
  assert.equal(offersAnother(AT_3PM, NOON), true);
  assert.equal(offersAnother(AT_3PM, AT_3PM), false);
  const open = limitStop({ text: "You've hit your usage limit.", at: NOON }, null);
  assert.equal(open.resetAt, null);
  assert.equal(offersAnother(open.resetAt, AT_3PM), true);
});
