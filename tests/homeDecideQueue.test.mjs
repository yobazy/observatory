// Home's Decide: which question comes first, and putting one off with Later.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contentOf, hubOrder, placeOf, questionKey } from '../src/nebula/home/queue.ts';
import { backWhen, laterChoices, readPutOffs, stillOff, stopLine, untilMs, wallClock } from '../src/nebula/home/later.ts';
import { readCard } from '../src/nebula/replycard.ts';

const card = (q) => readCard(`**Done.**\n\n**Needs you**\n1. ${q}  A Editorial · B Minimal`);
const w = (id, at, { prompt = false, q = 'Which homepage?', n = 3 } = {}) => ({ agent: { id, status_changed_at: at }, prompt, n, card: prompt ? null : card(q), earlier: [] });
const ids = (rows) => rows.map((r) => r.w.agent.id);

test('what holds a turn up goes first, then the oldest question', () => {
  const rows = [
    { w: w('new', 300), project: 'p1' },
    { w: w('old', 100), project: 'p1' },
    { w: w('prompt-new', 400, { prompt: true }), project: 'p2' },
    { w: w('prompt-old', 200, { prompt: true }), project: 'p3' },
  ];
  assert.deepEqual(ids(hubOrder(rows, null)), ['prompt-old', 'prompt-new', 'old', 'new']);
});

test('the project you are on is finished first, but never before a prompt', () => {
  const rows = [
    { w: w('a-old', 100), project: 'a' },
    { w: w('b-new', 300), project: 'b' },
    { w: w('b-mid', 200), project: 'b' },
    { w: w('a-prompt', 400, { prompt: true }), project: 'a' },
  ];
  assert.deepEqual(ids(hubOrder(rows, 'b')), ['a-prompt', 'b-mid', 'b-new', 'a-old']);
});

test('a question keeps its key when its reply says it again, and has another once it asks something else', () => {
  assert.equal(contentOf(w('a', 1)), contentOf(w('a', 9, { n: 7 })));
  assert.notEqual(contentOf(w('a', 1)), contentOf(w('a', 1, { q: 'Which footer?' })));
  assert.notEqual(questionKey(w('a', 1)), questionKey(w('b', 1)));
  assert.notEqual(contentOf(w('a', 1, { prompt: true })), contentOf(w('a', 2, { prompt: true })));
});

test('its place moves on as questions are done', () => {
  assert.equal(placeOf(0, 3), '1 of 3');
  assert.equal(placeOf(1, 2), '2 of 3');
});

test('Later offers this evening only while there is one, and Monday unless that is tomorrow', () => {
  const labels = (d) => laterChoices(d).map((c) => c.label);
  assert.deepEqual(labels(new Date(2026, 11, 24, 10)), ['In an hour', 'This evening, 6 PM', 'Tomorrow, 9 AM', 'Monday, 9 AM']);
  assert.deepEqual(labels(new Date(2026, 11, 27, 20)), ['In an hour', 'Tomorrow, 9 AM']);
  const tomorrow = laterChoices(new Date(2026, 11, 31, 23, 50)).find((c) => c.label.startsWith('Tomorrow'));
  assert.equal(tomorrow.until, '2027-01-01T09:00');
  assert.equal(untilMs(tomorrow.until), new Date(2027, 0, 1, 9).getTime());
});

test('a question stays put off until its time, over a restart, and comes back at once when it changes', () => {
  const now = new Date(2026, 11, 24, 15);
  const q = w('a', 1);
  const kept = readPutOffs(JSON.stringify({ a: { until: '2026-12-25T09:00', of: contentOf(q), at: now.getTime() } }), now.getTime());
  assert.equal(stillOff(kept.a, q, now.getTime()), true);
  assert.equal(stillOff(kept.a, q, new Date(2026, 11, 25, 8, 59).getTime()), true);
  assert.equal(stillOff(kept.a, q, new Date(2026, 11, 25, 9).getTime()), false);
  assert.equal(stillOff(kept.a, w('a', 5, { q: 'Which footer?' }), now.getTime()), false);
  assert.equal(stillOff(undefined, q, now.getTime()), false);
});

test('unreadable or ancient Later records are dropped', () => {
  const now = new Date(2026, 11, 24).getTime();
  assert.deepEqual(readPutOffs('nope', now), {});
  assert.deepEqual(readPutOffs('[1]', now), {});
  assert.deepEqual(readPutOffs(JSON.stringify({ a: { until: 'soon', of: 'x', at: 1 }, b: null, c: { until: '2026-01-01T09:00', of: 'x', at: 1 } }), now), {});
});

test('when it is back, and where a run stopped, in words', () => {
  const now = new Date(2026, 11, 24, 15);
  assert.equal(backWhen('2026-12-25T09:00', now), 'tomorrow at 9:00 AM');
  assert.equal(backWhen('2026-12-24T18:00', now), 'today at 6:00 PM');
  assert.equal(backWhen('2026-12-28T09:00', now), 'Monday at 9:00 AM');
  assert.equal(stopLine(2, ['2026-12-25T09:00'], now), '2 sent · 1 saved for tomorrow');
  assert.equal(stopLine(0, ['2026-12-25T09:00', wallClock(new Date(2026, 11, 28, 9))], now), '2 saved for later');
  assert.equal(stopLine(1, [], now), '1 sent');
  assert.equal(stopLine(0, [], now), 'Nothing needs you');
});
