import test from 'node:test';
import assert from 'node:assert/strict';
import {
  barProviders,
  byMostUsed,
  chipParts,
  chipState,
  chipText,
  chipTitle,
  extraText,
  headline,
  isUrgent,
  leftText,
  level,
  nextReset,
  percentText,
  planLabel,
  resetDuration,
  resetLabel,
  resetsIn,
  rolled,
  sections,
  tightest,
  windowLabel,
} from '../src/nebula/planLimits.ts';

const NOW = Date.UTC(2026, 11, 12, 12, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const win = (usedPercent, windowMinutes, resetsAt) => ({ usedPercent, windowMinutes, resetsAt });
const prov = (over = {}) => ({
  provider: 'claude',
  status: 'ok',
  session: null,
  weekly: null,
  fableWeekly: null,
  monthly: null,
  extra: null,
  plan: null,
  error: null,
  updatedAt: NOW,
  ...over,
});

const claude = prov({
  plan: 'max_20x',
  session: win(34, 300, NOW + 3 * HOUR + 12 * MIN + 30_000),
  weekly: win(12, 10080, NOW + 4 * DAY + 2 * HOUR),
  fableWeekly: win(19.4, 10080, NOW + 17 * HOUR + 19 * MIN),
});

test('reset times floor to whole units: 47m, 3h 54m, 6d 7h, and now once passed', () => {
  assert.equal(resetDuration(47 * MIN + 59_000), '47m');
  assert.equal(resetDuration(30_000), '0m');
  assert.equal(resetDuration(3 * HOUR + 54 * MIN + 59_000), '3h 54m');
  assert.equal(resetDuration(2 * HOUR), '2h');
  assert.equal(resetDuration(6 * DAY + 7 * HOUR + 59 * MIN), '6d 7h');
  assert.equal(resetDuration(3 * DAY), '3d');
  assert.equal(resetDuration(0), 'now');
  assert.equal(resetDuration(-5), 'now');
});

test('a window without a reset time is labelled by its length', () => {
  assert.equal(windowLabel(300), '5h');
  assert.equal(windowLabel(10080), 'wk');
  assert.equal(windowLabel(20160), '2wk');
  assert.equal(windowLabel(43200), '30d');
  assert.equal(windowLabel(60), '1h');
  assert.equal(windowLabel(45), '45m');
  assert.equal(windowLabel(90), '90m');
  assert.equal(resetLabel(win(5, 10080, null), NOW), 'wk');
  assert.equal(resetLabel(win(5, 300, NOW + 47 * MIN), NOW), '47m');
  assert.equal(resetsIn(win(5, 300, NOW + 3 * HOUR + 54 * MIN), NOW), 'Resets in 3h 54m');
  assert.equal(resetsIn(win(5, 300, NOW - 1), NOW), 'Resets now');
  assert.equal(resetsIn(win(5, 300, null), NOW), null);
});

test('percents round and clamp, and say what is left', () => {
  assert.equal(percentText(33.6), '34%');
  assert.equal(percentText(120), '100%');
  assert.equal(percentText(-3), '0%');
  assert.equal(percentText(NaN), '0%');
  assert.equal(leftText(34.2), '66% left');
});

test('one colour scale: green under 80, yellow from 80, red from 90', () => {
  // By the percent as shown: 79.6 reads 80%.
  assert.deepEqual([79, 79.4, 79.6, 80, 89, 89.4, 89.6, 90, 100].map(level), ['ok', 'ok', 'warn', 'warn', 'warn', 'warn', 'high', 'high', 'high']);
});

test('the windows come session, week, then Fable; the month only without a session or a week', () => {
  assert.deepEqual(sections(claude).map((s) => [s.key, s.short, s.title]), [
    ['session', '5h', '5-hour'],
    ['weekly', 'wk', 'Weekly'],
    ['fable', 'Fable', 'Fable weekly'],
  ]);
  const cap = prov({ monthly: win(25, 43200, null) });
  assert.deepEqual(sections(cap).map((s) => s.key), ['monthly']);
  assert.deepEqual(sections({ ...cap, weekly: win(5, 10080, null) }).map((s) => s.key), ['weekly']);
});

test('the headline window is the most used, Fable included, the first on a tie', () => {
  assert.equal(tightest(claude).key, 'session');
  assert.equal(tightest(prov({ weekly: win(64, 10080, null), fableWeekly: win(70, 10080, null) })).key, 'fable');
  assert.equal(tightest(prov({ session: win(40, 300, null), weekly: win(40, 10080, null) })).key, 'session');
  assert.equal(tightest(prov()), null);
});

test("a compact chip is the most-used percent; a detailed one the 5-hour's and the week's, with no reset times and no Fable", () => {
  assert.equal(chipText(claude, 'compact'), '34%');
  assert.equal(chipText(claude, 'detailed'), '34% · 12%');
  assert.deepEqual(chipParts(claude, 'detailed'), ['34%', '12%']);
  // Fable's week never heads the chip, however full.
  const fable = prov({ weekly: win(64, 10080, null), fableWeekly: win(95, 10080, null) });
  assert.equal(chipText(fable, 'compact'), '64%');
  assert.equal(chipText(fable, 'detailed'), '64%');
  // A spend cap's month, when that's all there is.
  assert.equal(chipText(prov({ monthly: win(25, 43200, null) }), 'detailed'), '25%');
  assert.equal(chipText(prov(), 'compact'), '');
});

test('a chip is loading before the first read, -- with nothing to read, an alert on a failure with nothing kept, stale after 30 minutes of failures', () => {
  assert.equal(chipState(null, NOW), 'loading');
  assert.equal(chipState(prov({ status: 'unavailable', error: 'Sign in' }), NOW), 'unavailable');
  assert.equal(chipState(prov({ status: 'ok' }), NOW), 'unavailable');
  assert.equal(chipState(prov({ status: 'error', updatedAt: 0, error: 'down' }), NOW), 'error');
  assert.equal(chipState({ ...claude, status: 'error', updatedAt: NOW - 29 * MIN }, NOW), 'ok');
  assert.equal(chipState({ ...claude, status: 'error', updatedAt: NOW - 31 * MIN }, NOW), 'stale');
  assert.equal(chipState(claude, NOW), 'ok');
  // Only Fable's week read: nothing the chip shows.
  assert.equal(chipState(prov({ fableWeekly: win(5, 10080, null) }), NOW), 'unavailable');
});

test('providers sort by their most-used own window, Fable left out, and one at 80% is urgent', () => {
  const codex = prov({ provider: 'codex', session: win(22, 300, null), weekly: win(61, 10080, null) });
  const fableOnly = prov({ provider: 'other', fableWeekly: win(99, 10080, null) });
  assert.deepEqual(byMostUsed([claude, fableOnly, codex]).map((p) => p.provider), ['codex', 'claude', 'other']);
  assert.equal(isUrgent(codex), false);
  assert.equal(isUrgent(prov({ weekly: win(80, 10080, null) })), true);
  assert.equal(isUrgent(prov({ weekly: win(20, 10080, null), fableWeekly: win(95, 10080, null) })), false);
});

test('the bar shows providers with something to read, or the first as -- when none has', () => {
  const none = prov({ provider: 'codex', status: 'unavailable' });
  assert.deepEqual(barProviders({ providers: [claude, none] }).map((p) => p.provider), ['claude']);
  const signedOut = prov({ status: 'unavailable' });
  assert.deepEqual(barProviders({ providers: [signedOut, none] }), [signedOut]);
  assert.deepEqual(barProviders(null), []);
});

test("the phone's line names the tightest window across providers", () => {
  const codex = prov({ provider: 'codex', session: win(22, 300, NOW + 40 * MIN), weekly: win(61, 10080, NOW + 70 * MIN) });
  assert.deepEqual(headline({ providers: [claude, codex] }, NOW), { provider: 'codex', text: 'Codex 61% · 1h 10m', level: 'ok' });
  assert.deepEqual(headline({ providers: [claude] }, NOW), { provider: 'claude', text: 'Claude 34% · 3h 12m', level: 'ok' });
  const fable = prov({ fableWeekly: win(91, 10080, NOW + 2 * DAY) });
  assert.deepEqual(headline({ providers: [fable] }, NOW), { provider: 'claude', text: 'Claude Fable 91% · 2d', level: 'high' });
  assert.equal(headline({ providers: [prov({ status: 'unavailable' })] }, NOW), null);
});

test('plans, tooltips and overage read in words', () => {
  assert.equal(planLabel('max_20x'), 'Max 20x');
  assert.equal(planLabel('pro'), 'Pro');
  assert.equal(planLabel(''), null);
  assert.equal(
    chipTitle(claude, NOW),
    'Claude · Max 20x\n5-hour: 34% used, resets in 3h 12m\nWeekly: 12% used, resets in 4d 2h\nFable weekly: 19% used, resets in 17h 19m',
  );
  assert.equal(extraText({ enabled: true, spent: 12, limit: 50, currency: 'USD' }), '$12.00 of $50.00 extra');
  assert.equal(extraText({ enabled: false, spent: 12, limit: 50, currency: 'USD' }), null);
});

test('a window whose reset has passed shows as started again at 0 with no countdown, and the soonest reset ahead says when to read again', () => {
  const spent = prov({ session: win(100, 300, NOW + 10 * MIN), weekly: win(46, 10080, NOW + 2 * DAY), fableWeekly: win(58, 10080, NOW + 2 * DAY) });
  const report = { providers: [spent] };
  // Before the reset nothing changes: the same object, so nothing re-renders.
  assert.equal(rolled(report, NOW + 9 * MIN), report);
  assert.equal(nextReset(report, NOW), NOW + 10 * MIN);
  // Once it passes: the session reads 0%, the others stand, the chip follows.
  const after = rolled(report, NOW + 10 * MIN);
  assert.deepEqual(after.providers[0].session, win(0, 300, null));
  assert.deepEqual(after.providers[0].weekly, spent.weekly);
  assert.equal(chipText(after.providers[0], 'compact'), '46%');
  assert.equal(chipText(spent, 'compact'), '100%');
  assert.equal(nextReset(report, NOW + 10 * MIN), NOW + 2 * DAY);
  assert.equal(nextReset({ providers: [prov()] }, NOW), null);
  assert.equal(rolled(null, NOW), null);
});
