// Home's usage counts: once a question, your own time only, nothing when off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HubClock, IDLE_MS } from '../src/nebula/home/clock.ts';
import { cleanEvent, makeEvent } from '../src/nebula/metricsSchema.ts';

const START = Date.parse('2026-12-24T12:00:00Z');
function rig(stored = null) {
  const r = { t: START, on: true, out: [], stored };
  r.io = { on: () => r.on, track: (k, n, f) => r.out.push({ k, n, ...f }), now: () => r.t, load: () => r.stored, save: (raw) => (r.stored = raw) };
  r.clock = new HubClock(r.io);
  r.names = () => r.out.map((e) => e.n);
  r.last = (n) => r.out.filter((e) => e.n === n).at(-1);
  return r;
}
const KEY = 'agent-1|/Users/dev/code/secret Which homepage?';

test('time to first pick and to sent is your own; the rest is waiting', () => {
  const r = rig();
  r.clock.show(KEY, 'visual');
  r.t += 4000;
  r.clock.picked(KEY);
  r.clock.show(null, null); // off Home for an hour
  r.t += 3600_000;
  r.clock.show(KEY, 'visual');
  r.t += 2000;
  r.clock.here(false); // the window behind another
  r.t += 10_000;
  r.clock.here(true);
  r.t += 1000;
  r.clock.sent(KEY);
  assert.deepEqual(r.last('home.first_pick'), { k: 'timing', n: 'home.first_pick', ms: 4000, via: 'visual' });
  assert.deepEqual(r.last('home.sent'), { k: 'timing', n: 'home.sent', ms: 7000, via: 'visual', from: 'home' });
  assert.equal(r.last('home.waited').ms, 3610_000);
});

test('a minute without a key stops the clock until the next one', () => {
  const r = rig();
  r.clock.show(KEY, 'text');
  r.t += IDLE_MS + 500_000;
  r.clock.touch();
  r.t += 1000;
  assert.equal(r.clock.active(KEY), IDLE_MS + 1000);
});

test('each question counts once, shown again, picked again, and over a restart', () => {
  const r = rig();
  for (let i = 0; i < 3; i++) {
    r.clock.show(KEY, 'visual');
    r.clock.picked(KEY);
    r.clock.count(KEY, 'home.context');
    r.clock.count(KEY, 'home.preview_missing', { kind: 'gone' });
    r.clock.show(null, null);
  }
  const again = rig(r.stored);
  again.clock.show(KEY, 'visual');
  again.clock.picked(KEY);
  again.clock.count(KEY, 'home.context');
  again.clock.sent(KEY);
  again.clock.sent(KEY);
  assert.deepEqual(r.names(), ['home.review', 'home.first_pick', 'home.context', 'home.preview_missing']);
  assert.deepEqual(again.names(), ['home.sent', 'home.waited']);
});

test('each deferral counts, and each return', () => {
  const r = rig();
  for (const until of ['a', 'a', 'b']) r.clock.count(KEY, 'home.later', {}, until);
  assert.equal(r.names().filter((n) => n === 'home.later').length, 2);
});

test('opening its thread first is told apart', () => {
  const r = rig();
  r.clock.show(KEY, 'visual');
  r.clock.thread(KEY);
  r.clock.sent(KEY);
  assert.equal(r.last('home.sent').from, 'thread');
});

test('a question Home cannot take is no eligible review', () => {
  const r = rig();
  r.clock.show(KEY, null);
  assert.deepEqual(r.out, []);
});

test('turned off, nothing is noted or kept, and what was begun is forgotten', () => {
  const r = rig();
  r.clock.show(KEY, 'visual');
  r.on = false;
  r.t += 5000;
  r.clock.picked(KEY);
  r.clock.sent(KEY);
  r.clock.show('other', 'visual');
  r.clock.count(KEY, 'home.context');
  r.clock.note('home.resume_open');
  assert.deepEqual(r.names(), ['home.review']);
  assert.equal(r.stored, '{}');
  r.on = true;
  r.clock.sent(KEY); // half a question's time is no count
  assert.deepEqual(r.names(), ['home.review']);
});

test('every event passes the schema, and nothing of the question is in one or in what is kept', () => {
  const r = rig();
  r.clock.show(KEY, 'visual');
  r.clock.picked(KEY);
  r.clock.count(KEY, 'home.later', { kind: 'due' }, '2026-12-25T09:00');
  r.clock.note('home.resume_open', { kind: 'preview' });
  r.clock.sent(KEY);
  for (const { k, n, ...f } of r.out) assert.ok(cleanEvent(makeEvent({ app: 'desktop', sid: 'a1b2c3d4' }, k, n, f, START), START), n);
  assert.doesNotMatch(JSON.stringify(r.out) + r.stored, /secret|agent-1|homepage/i);
});

test('a thread opened from anywhere counts once the question was shown, not before', () => {
  for (const [ago, from] of [[1000, 'home'], [-1000, 'thread']]) {
    const r = rig();
    const at = r.t;
    r.clock.show(KEY, 'text');
    r.t += 5000;
    r.clock.thread(KEY, at - ago);
    r.clock.sent(KEY);
    assert.equal(r.last('home.sent').from, from);
  }
});
