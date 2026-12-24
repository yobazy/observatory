import test from 'node:test';
import assert from 'node:assert/strict';
import { readMetrics, receivedMetrics } from '../src/nebula/sessionMetrics.ts';

const row = { session: { Agent: 'a1' }, pid: 4312, rss_bytes: 1, procs: 1, prewarm: null };
const reply = (req_id, sessions) => ({ req_id, snapshot: { sessions } });

test("a reply reaches the read that asked for it, and no other", async () => {
  const asked = [];
  const first = readMetrics(1, async (...a) => void asked.push(a));
  const second = readMetrics(2, async () => {});
  receivedMetrics(reply(9, [{ ...row, pid: 9 }]));
  receivedMetrics(reply(2, []));
  receivedMetrics(reply(1, [row]));
  assert.deepEqual(asked, [['GetMetrics', { req_id: 1 }]]);
  assert.deepEqual(await first, [row]);
  assert.deepEqual(await second, []);
});

test('with nebula away the read gives up, so Activity still lists the projects', async () => {
  assert.equal(await readMetrics(3, async () => { throw new Error('not connected'); }), null);
});
