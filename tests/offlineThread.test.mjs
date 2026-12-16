import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineTitle, offlineWhy, sendGate } from '../src/nebula/offlineThread.ts';

// Local times, so the words don't depend on the machine's time zone.
// Tuesday, Dec 15 2026, 4:00 PM.
const now = new Date(2026, 11, 15, 16, 0).getTime();
const idle = { idle: true, atPrompt: false, queued: 0 };

test("a thread on an unreachable machine can't send, and says why", () => {
  assert.deepEqual(sendGate({ ...idle, machine: 'pc', link: { state: 'unreachable' } }), {
    canSend: false,
    blocked: "Messages can't be sent until pc reconnects.",
  });
});

test('a machine coming back (connecting) or gone from the list still blocks', () => {
  assert.deepEqual(sendGate({ ...idle, machine: 'pc', link: { state: 'connecting' } }), {
    canSend: false,
    blocked: "Messages can't be sent until pc reconnects.",
  });
  assert.deepEqual(sendGate({ ...idle, machine: 'studio', link: undefined }), {
    canSend: false,
    blocked: "Messages can't be sent until studio reconnects.",
  });
});

test("a connected machine's thread, and this Mac's, send or queue as before", () => {
  assert.deepEqual(sendGate({ ...idle, machine: 'pc', link: { state: 'connected' } }), { canSend: true, blocked: null });
  assert.deepEqual(sendGate({ ...idle, machine: null, link: undefined }), { canSend: true, blocked: null });
  // Mid-turn: it queues.
  assert.deepEqual(sendGate({ idle: false, atPrompt: false, queued: 0, machine: null, link: undefined }), { canSend: false, blocked: null });
  // Back at its prompt while subagents run: it sends, unless a prompt is queued ahead.
  assert.deepEqual(sendGate({ idle: false, atPrompt: true, queued: 0, machine: 'pc', link: { state: 'connected' } }), { canSend: true, blocked: null });
  assert.deepEqual(sendGate({ idle: false, atPrompt: true, queued: 1, machine: 'pc', link: { state: 'connected' } }), { canSend: false, blocked: null });
});

test('the card says since when: the time today, the date before that, nothing when unknown', () => {
  assert.equal(offlineTitle('pc', new Date(2026, 11, 15, 14, 14).getTime(), now), 'pc is unreachable · since 2:14 PM');
  assert.equal(offlineTitle('pc', new Date(2026, 11, 14, 23, 5).getTime(), now), 'pc is unreachable · since Dec 14, 11:05 PM');
  assert.equal(offlineTitle('pc', null, now), 'pc is unreachable');
});

test("the card's why follows this Mac's network first, then the machine's last look", () => {
  assert.equal(offlineWhy('asleep', false), "This Mac has no network. It reconnects once it's back.");
  assert.equal(offlineWhy('asleep', true), 'No answer: it may be asleep or off the tailnet. Wake it, or check Tailscale on both.');
  assert.equal(offlineWhy('server_off', true), 'It answers, but its Observatory server is off. Start it there.');
  assert.equal(offlineWhy('connected', true), "Its server answers again. The thread's connection is coming back.");
  assert.equal(offlineWhy('checking', true), 'The connection dropped. Checking whether it answers…');
  assert.equal(offlineWhy(undefined, true), 'The connection dropped. Checking whether it answers…');
});
