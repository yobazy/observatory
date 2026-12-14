import test from 'node:test';
import assert from 'node:assert/strict';
import { arrivalMotion, arrivalPhase, pillTime } from '../src/nebula/arrival.ts';

// A thread with one earlier turn: you asked, it answered.
const T0 = 1_765_700_000; // Unix seconds
const earlier = [
  { n: 0, kind: 'you', text: 'Where does the cart get written?', at: T0, steps: [] },
  { n: 1, kind: 'claude', text: 'In src/cart/sync.ts.', at: T0 + 20, steps: [] },
];
const you = { n: 2, kind: 'you', text: 'Fix the race', at: T0 + 100, steps: [] };
const sentAt = (T0 + 100) * 1000;
const sent = (delivered = true) => ({ after: 1, at: sentAt, delivered });
const step = (tool, target, ok) => ({ tool, target, ok });

test('sending: the daemon has not got the message yet', () => {
  const a = arrivalPhase(earlier, 'finished', sent(false));
  assert.equal(a.phase, 'sending');
  assert.equal(a.seen, false);
  assert.equal(a.pill, false);
  assert.equal(a.since, sentAt);
});

test('sending: delivered, but neither in the log nor running yet', () => {
  assert.equal(arrivalPhase(earlier, 'finished', sent()).phase, 'sending');
});

test('seen: the message is in the log, and the turn has not started', () => {
  const a = arrivalPhase([...earlier, you], 'finished', sent());
  assert.deepEqual(a, { phase: 'seen', label: 'Seen', seen: true, pill: false, message: 2, since: sentAt });
});

test('getting ready: running, with nothing after the message yet', () => {
  const a = arrivalPhase([...earlier, you], 'running', sent());
  assert.deepEqual(a, { phase: 'getting-ready', label: 'Getting ready', seen: true, pill: true, message: 2, since: sentAt });
});

test('getting ready: running before the log has the message', () => {
  const a = arrivalPhase(earlier, 'running', sent());
  assert.equal(a.phase, 'getting-ready');
  assert.equal(a.message, null);
});

test('working: a step under way, labelled with what it is doing', () => {
  const steps = { n: 3, kind: 'steps', text: '', at: T0 + 110, steps: [step('Read', '/repo/src/cart/sync.ts', true), step('Bash', 'npm test', null)] };
  const a = arrivalPhase([...earlier, you, steps], 'running', sent());
  assert.equal(a.phase, 'working');
  assert.equal(a.label, 'Running npm test');
  assert.equal(a.pill, true);
  assert.equal(a.seen, true);
});

test('working: a file being read says which', () => {
  const steps = { n: 3, kind: 'steps', text: '', at: T0 + 110, steps: [step('Read', '/repo/src/cart/sync.ts', null)] };
  assert.equal(arrivalPhase([...earlier, you, steps], 'running', sent()).label, 'Reading sync.ts');
});

test('thinking: every step back and the turn still going', () => {
  const steps = { n: 3, kind: 'steps', text: '', at: T0 + 110, steps: [step('Read', '/repo/a.ts', true)] };
  const a = arrivalPhase([...earlier, you, steps], 'running', sent());
  assert.equal(a.phase, 'thinking');
  assert.equal(a.label, 'Thinking');
});

test('thinking: a word mid-turn is not the reply landing', () => {
  const said = { n: 3, kind: 'claude', text: "I'll read the sync code first.", at: T0 + 105, steps: [] };
  assert.equal(arrivalPhase([...earlier, you, said], 'running', sent()).phase, 'thinking');
});

test('landed: a reply after the message and the turn over; Seen and the pill go', () => {
  const reply = { n: 3, kind: 'claude', text: 'Fixed.', at: T0 + 130, steps: [] };
  const a = arrivalPhase([...earlier, you, reply], 'finished', sent());
  assert.equal(a.phase, 'landed');
  assert.equal(a.seen, false);
  assert.equal(a.pill, false);
});

test('waiting: a question to you keeps Seen but drops the pill', () => {
  const a = arrivalPhase([...earlier, you], 'needs_feedback', sent());
  assert.equal(a.phase, 'waiting');
  assert.equal(a.seen, true);
  assert.equal(a.pill, false);
});

test('stopped: a turn you stopped shows neither', () => {
  const stop = { n: 3, kind: 'stopped', text: '', at: T0 + 105, steps: [] };
  const a = arrivalPhase([...earlier, you, stop], 'finished', sent());
  assert.equal(a.phase, 'stopped');
  assert.equal(a.seen, false);
  assert.equal(a.pill, false);
});

test('the reply to the sent message counts, not an older one', () => {
  // Sent after entry 3; the reply at 1 is before it.
  const a = arrivalPhase([...earlier, you, { n: 3, kind: 'claude', text: 'Fixed.', at: T0 + 130, steps: [] }, { n: 4, kind: 'you', text: 'Now push', at: T0 + 200, steps: [] }], 'running', { after: 3, at: (T0 + 200) * 1000, delivered: true });
  assert.equal(a.phase, 'getting-ready');
  assert.equal(a.message, 4);
});

test('a compaction recap after the message is not a reply', () => {
  const recap = { n: 3, kind: 'summary', text: 'Earlier, …', at: T0 + 101, steps: [] };
  assert.equal(arrivalPhase([...earlier, you, recap], 'running', sent()).phase, 'getting-ready');
});

test('without a sent message, a running turn follows your last message from its log time', () => {
  const a = arrivalPhase([...earlier, you], 'running', null);
  assert.equal(a.phase, 'getting-ready');
  assert.equal(a.since, (T0 + 100) * 1000);
});

test('without a sent message, a thread that is not running says nothing', () => {
  assert.equal(arrivalPhase([...earlier, you], 'finished', null).phase, 'idle');
  assert.equal(arrivalPhase([], 'running', null).phase, 'idle');
});

test('the pill adds the time only past 10 seconds', () => {
  assert.equal(pillTime({ since: 1_000_000 }, 1_000_000 + 10_600), null);
  assert.equal(pillTime({ since: 1_000_000 }, 1_000_000 + 12_400), '12s');
  assert.equal(pillTime({ since: 1_000_000 }, 1_000_000 + 65_000), '1m 5s');
  assert.equal(pillTime({ since: null }, 1_000_000), null);
});

test('under Reduce motion the pill does not pulse and the reply does not move', () => {
  assert.deepEqual(arrivalMotion(true), { '--land-rise': '0px', '--word-rise': '0px', '--pill-pulse': 'none' });
  assert.deepEqual(arrivalMotion(false), { '--land-rise': '8px', '--word-rise': '4px', '--pill-pulse': 'rd-pill-breathe' });
});
