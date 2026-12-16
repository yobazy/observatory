import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedWords, explain, finished, isTrouble, offersRetry, probeWeb, readAlive, readSeen, started, stateLabel } from '../src/nebula/machineHealth.ts';

const asleep = { state: 'asleep', detail: 'no answer in 5 seconds' };
const off = { state: 'server_off', detail: 'tailscale serve answered (502), but nothing is running behind it' };
const up = { state: 'connected', name: 'pc', version: '0.9.3' };

test('the first look, and a Retry, show checking; a routine recheck keeps what shows', () => {
  assert.deepEqual(started(undefined, false), { state: 'checking', probe: undefined, busy: true });
  const down = { state: 'asleep', probe: asleep, busy: false };
  assert.deepEqual(started(down, false), { state: 'asleep', probe: asleep, busy: true });
  assert.deepEqual(started(down, true), { state: 'checking', probe: asleep, busy: true });
});

test('a connected machine that stops answering is reconnecting, then down after a second miss', () => {
  const first = finished({ state: 'connected', probe: up, busy: true, checkedAt: 1000, seenAt: 1000 }, asleep, 2000);
  assert.deepEqual(first, { health: { state: 'reconnecting', probe: asleep, busy: false, checkedAt: 2000, seenAt: 1000 }, again: true });
  const second = finished(first.health, off, 3000);
  assert.deepEqual(second, { health: { state: 'server_off', probe: off, busy: false, checkedAt: 3000, seenAt: 1000 }, again: false });
  assert.deepEqual(finished(second.health, up, 4000), {
    health: { state: 'connected', probe: up, busy: false, checkedAt: 4000, seenAt: 4000 },
    again: false,
  });
  // Never connected: straight to what the look found.
  assert.equal(finished(undefined, asleep, 5000).health.state, 'asleep');
});

test('a health result says when it was checked, and when the machine was last seen', () => {
  // Never seen: checked, nothing seen.
  assert.deepEqual(finished(undefined, asleep, 5000).health, { state: 'asleep', probe: asleep, busy: false, checkedAt: 5000 });
  assert.deepEqual(finished(undefined, up, 5000).health, { state: 'connected', probe: up, busy: false, checkedAt: 5000, seenAt: 5000 });
  // A look starting keeps the last one's times, by hand or not.
  const down = { state: 'asleep', probe: asleep, busy: false, checkedAt: 5000, seenAt: 1000 };
  assert.deepEqual(started(down, true), { state: 'checking', probe: asleep, busy: true, checkedAt: 5000, seenAt: 1000 });
  assert.deepEqual(started(down, false), { ...down, busy: true });
});

test('a machine says when it was checked, and one down over a day when it was last seen', () => {
  const now = new Date(2026, 11, 15, 9, 30).getTime();
  const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(checkedWords(undefined, now), '');
  assert.equal(checkedWords({ state: 'checking', busy: true }, now), '');
  assert.equal(checkedWords({ state: 'connected', probe: up, busy: false, checkedAt: at(15, 0, 12), seenAt: at(15, 0, 12) }, now), 'Checked at 12:12 AM');
  assert.equal(checkedWords({ state: 'connected', probe: up, busy: false, checkedAt: at(15, 0, 12) }, now, true), 'Checked at 00:12');
  assert.equal(checkedWords({ state: 'connected', probe: up, busy: false, checkedAt: at(14, 21, 5) }, now), 'Checked Dec 14 at 9:05 PM');
  // Down for under a day: just the check.
  assert.equal(checkedWords({ state: 'asleep', probe: asleep, busy: false, checkedAt: at(15, 9, 29), seenAt: at(14, 18, 0) }, now), 'Checked at 9:29 AM');
  // Down for over a day: the day it was last seen first.
  assert.equal(
    checkedWords({ state: 'asleep', probe: asleep, busy: false, checkedAt: at(15, 9, 29), seenAt: at(14, 8, 0) }, now),
    'Seen Dec 14 · checked at 9:29 AM',
  );
  // A Retry of it under way keeps the line.
  assert.equal(
    checkedWords({ state: 'checking', probe: off, busy: true, checkedAt: at(15, 9, 29), seenAt: at(12, 8, 0) }, now),
    'Seen Dec 12 · checked at 9:29 AM',
  );
});

test('when machines were last seen reads back, and a broken record reads as none', () => {
  assert.deepEqual(readSeen('{"https://pc.example.ts.net":1765800000000}'), { 'https://pc.example.ts.net': 1765800000000 });
  assert.deepEqual(readSeen('{"a":1765800000000,"b":"yesterday","c":-4,"d":null}'), { a: 1765800000000 });
  assert.deepEqual(readSeen(null), {});
  assert.deepEqual(readSeen('not json'), {});
  assert.deepEqual(readSeen('[1,2]'), {});
  assert.deepEqual(readSeen('7'), {});
});

test('a down machine offers Retry, and keeps it while its Retry looks', () => {
  assert.equal(offersRetry({ state: 'asleep', probe: asleep, busy: false }), true);
  assert.equal(offersRetry({ state: 'checking', probe: off, busy: true }), true);
  assert.equal(offersRetry({ state: 'checking', probe: up, busy: true }), false);
  assert.equal(offersRetry({ state: 'checking', busy: true }), false);
  assert.equal(offersRetry({ state: 'reconnecting', probe: asleep, busy: false }), false);
  assert.equal(offersRetry(undefined), false);
});

test('only asleep and server off are trouble', () => {
  assert.deepEqual(
    ['checking', 'connected', 'reconnecting', 'asleep', 'server_off'].filter(isTrouble),
    ['asleep', 'server_off'],
  );
  assert.equal(stateLabel('server_off'), 'server off');
  assert.equal(stateLabel('connected'), '');
});

test('hovering says the state in plain words, with what the last look saw', () => {
  assert.equal(
    explain('pc', { state: 'asleep', probe: asleep, busy: false }),
    "pc didn't answer: it may be asleep or off the tailnet. No answer in 5 seconds.",
  );
  assert.equal(
    explain('pc', { state: 'server_off', probe: off, busy: false }),
    'pc answered, but not as a working Observatory: its server may be off. Tailscale serve answered (502), but nothing is running behind it.',
  );
  assert.equal(explain('pc', { state: 'connected', probe: up, busy: false }), 'pc is answering (Observatory 0.9.3).');
  assert.equal(explain('pc', undefined), 'Checking whether pc answers…');
  assert.equal(
    explain('pc', { state: 'reconnecting', probe: asleep, busy: false }),
    'pc stopped answering. Checking again… No answer in 5 seconds.',
  );
});

test("/alive's answer: Observatory's JSON, an older server's ok, or someone else", () => {
  assert.deepEqual(readAlive('{"app":"observatory","name":"pc","version":"0.9.3"}'), up);
  assert.deepEqual(readAlive('ok\n'), { state: 'connected' });
  assert.deepEqual(readAlive('{"app":"observatory","name":7}'), { state: 'connected' });
  assert.deepEqual(readAlive('<html>'), { state: 'server_off', detail: 'something answered, but not Observatory' });
  assert.deepEqual(readAlive('{"app":"orca"}'), { state: 'server_off', detail: 'something answered, but not Observatory' });
});

/** A fetch that answers by mode: what the CORS request does, and what the no-cors one does. */
const fake = (cors, noCors) => async (url, init) => {
  assert.equal(url, 'https://pc.example.ts.net/alive');
  const how = init.mode === 'no-cors' ? noCors : cors;
  if (how === 'hang')
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  if (how instanceof Error) throw how;
  return how;
};

test('a web page tells connected, server off and asleep apart', async () => {
  const ok = new Response('{"app":"observatory","name":"pc"}', { status: 200 });
  assert.deepEqual(await probeWeb('https://pc.example.ts.net', fake(ok)), { state: 'connected', name: 'pc' });
  // The CORS read is refused, but something answers.
  assert.deepEqual(await probeWeb('https://pc.example.ts.net', fake(new TypeError('cors'), new Response(null, { status: 200 }))), {
    state: 'server_off',
    detail: "it answered, but not to this page: its server may be off, or it doesn't list this machine with --peer",
  });
  // Nothing answers at all.
  assert.deepEqual(await probeWeb('https://pc.example.ts.net', fake(new TypeError('net'), new TypeError('net'))), {
    state: 'asleep',
    detail: 'the connection failed',
  });
  // No answer in time.
  assert.deepEqual(await probeWeb('https://pc.example.ts.net', fake('hang'), 20), { state: 'asleep', detail: 'no answer in 0 seconds' });
  // A read that's allowed but fails.
  assert.deepEqual(await probeWeb('https://pc.example.ts.net', fake(new Response('', { status: 500 }))), {
    state: 'server_off',
    detail: 'it answered with HTTP 500',
  });
});
