import test from 'node:test';
import assert from 'node:assert/strict';

const { deliverLogged, logHandoff, parseTraffic, trafficRecent } = await import('../src/nebula/traffic.ts');

/** A lead's queue as queue.ts would be: `queued` lines waiting, or none. */
function stubQueue(last = null) {
  const sent = [];
  const edits = [];
  return {
    sent,
    edits,
    q: {
      last: () => last,
      enqueue: async (text) => {
        sent.push(text);
        return 'sent';
      },
      edit: (id, text) => {
        edits.push({ id, text });
        return true;
      },
    },
  };
}

function stubWrite() {
  const written = [];
  return { written, write: async (e) => void written.push(e) };
}

test('enqueue() sending a lead line writes one update line, from the thread to the lead', async () => {
  const { q, sent } = stubQueue();
  const { written, write } = stubWrite();
  const line = '[observatory] finished: Fix login on fix-login (agent a1): 14 tests pass';
  const how = await deliverLogged('lead-1', [{ from: 'a1', line }], q, write);
  assert.equal(how, 'sent');
  assert.deepEqual(sent, [line]);
  assert.deepEqual(written, [{ from: 'a1', to: 'lead-1', kind: 'update', text: line }]);
});

test('lines batched into a busy lead\'s queue are each logged once, and nothing sent logs nothing', async () => {
  const { q, edits } = stubQueue({ id: 'p1', text: '[observatory] failed: X on x (agent a0)' });
  const { written, write } = stubWrite();
  const how = await deliverLogged(
    'lead-1',
    [
      { from: 'a1', line: '[observatory] finished: A on a (agent a1)' },
      { from: 'a2', line: '[observatory] needs you: B on b (agent a2)' },
    ],
    q,
    write,
  );
  assert.equal(how, 'added');
  assert.equal(edits.length, 1);
  assert.deepEqual(
    written.map((e) => [e.from, e.to, e.kind]),
    [
      ['a1', 'lead-1', 'update'],
      ['a2', 'lead-1', 'update'],
    ],
  );
  const none = stubWrite();
  assert.equal(await deliverLogged('lead-1', [], stubQueue().q, none.write), null);
  assert.deepEqual(none.written, []);
});

test('a handoff is logged as kind handoff', async () => {
  const { written, write } = stubWrite();
  await logHandoff({ from: 'top', to: 'lead-2', text: '[observatory] from the top lead: add dark mode' }, write);
  assert.deepEqual(written, [{ from: 'top', to: 'lead-2', kind: 'handoff', text: '[observatory] from the top lead: add dark mode' }]);
});

test('parseTraffic() skips malformed lines among good ones', () => {
  const good = (at, kind = 'ask') => JSON.stringify({ at, from: 't1', to: 'lead-1', kind, text: 'hi' });
  const lines = [
    good('2026-11-28T09:00:00Z'),
    '{"at":"2026-11-28T09:01:00Z","from":"t1","to":"lead-1","kind":"ask","te',
    'not json',
    '',
    'null',
    '[1,2]',
    JSON.stringify({ at: 'yesterday', from: 't1', to: 'x', kind: 'ask', text: '' }),
    JSON.stringify({ at: '2026-11-28T09:02:00Z', from: '', to: 'x', kind: 'ask', text: '' }),
    JSON.stringify({ at: '2026-11-28T09:02:00Z', from: 't1', to: 'x', kind: 'shout', text: '' }),
    good('2026-11-28T09:03:00Z', 'update'),
    JSON.stringify({ at: '2026-11-28T09:04:00Z', from: 't1', to: 'p-shop', kind: 'spawn' }),
  ];
  const got = parseTraffic(lines);
  assert.deepEqual(
    got.map((e) => [new Date(e.at).toISOString(), e.kind, e.text]),
    [
      ['2026-11-28T09:00:00.000Z', 'ask', 'hi'],
      ['2026-11-28T09:03:00.000Z', 'update', 'hi'],
      ['2026-11-28T09:04:00.000Z', 'spawn', ''],
    ],
  );
  assert.deepEqual(got[0], { at: Date.parse('2026-11-28T09:00:00Z'), from: 't1', to: 'lead-1', kind: 'ask', text: 'hi' });
});

test('trafficRecent() keeps only entries within the window', () => {
  const now = Date.parse('2026-11-28T10:00:00Z');
  const at = (min) => ({ at: now - min * 60_000, from: 'a', to: 'b', kind: 'ask', text: `${min}m` });
  const entries = [at(15), at(10), at(5), at(1), at(-0.1)];
  assert.deepEqual(
    trafficRecent(entries, now, 10).map((e) => e.text),
    ['10m', '5m', '1m', '-0.1m'],
  );
  assert.deepEqual(
    trafficRecent(entries, now, 2).map((e) => e.text),
    ['1m', '-0.1m'],
  );
  assert.deepEqual(trafficRecent([], now, 10), []);
});
