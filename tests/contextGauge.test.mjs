import test from 'node:test';
import assert from 'node:assert/strict';
import { compactingIn, compactionSizes, gauge, keepMeter, windowOf } from '../src/nebula/contextGauge.ts';

const ctx = (tokens, model = 'claude-opus-5-5', window = undefined) => ({ tokens, model, window, at: 0 });

test('the gauge says used of the window, and its percent', () => {
  const g = gauge(ctx(80_000));
  assert.equal(g.window, 200_000);
  assert.equal(g.pct, 40);
  assert.equal(g.level, 'ok');
  assert.equal(g.label, 'Context 80k of 200k tokens, 40% used');
  assert.equal(g.readout, '80k / 200k (40%)');
});

test('the gauge warns past 80% used and fails past 92%', () => {
  assert.deepEqual(
    [160_000, 161_000, 184_000, 185_000, 260_000].map((t) => gauge(ctx(t, 'claude-sonnet-4-5')).level),
    ['ok', 'warn', 'warn', 'fail', 'ok'],
    '80% is still plain, 92% still a warning; past 200k it is a 1M window',
  );
  assert.equal(gauge(ctx(260_000)).window, 1_000_000);
});

test('a model asked for with 1M context has a 1M window', () => {
  assert.equal(windowOf(ctx(150_000, 'claude-opus-4-6[1m]')), 1_000_000);
  assert.equal(windowOf(ctx(150_000, 'Opus 4.6 (1M context)')), 1_000_000);
  assert.equal(gauge(ctx(150_000, 'claude-opus-4-6[1m]')).pct, 15);
  // The log's model id can't say [1m]; the machine's reading of the thread's setting can.
  assert.equal(windowOf(ctx(150_000, 'claude-opus-4-6'), 1_000_000), 1_000_000);
});

test('a window the log names wins, as Codex logs one', () => {
  assert.equal(windowOf(ctx(50_800, null, 258_400)), 258_400);
  assert.equal(gauge(ctx(50_800, null, 258_400)).pct, 20);
});

test('an unknown window shows the tokens alone, with no percent', () => {
  const g = gauge(ctx(50_800, null));
  assert.equal(g.window, null);
  assert.equal(g.pct, null);
  assert.equal(g.level, 'ok');
  assert.equal(g.label, 'Context 51k tokens used');
  assert.equal(g.readout, '51k tokens');
  assert.equal(windowOf(ctx(5_000, 'gpt-5-codex')), null);
});

test('a compaction says its sizes before and after', () => {
  assert.equal(compactionSizes({ before: 152_345, after: 9_800 }), '152k → 9.8k tokens');
  assert.equal(compactionSizes({ before: 152_345 }), '152k tokens before', 'no request since');
  assert.equal(compactionSizes({ before: 0, after: 9_800 }), '9.8k tokens after');
  assert.equal(compactionSizes({ before: 0 }), null);
});

test("the terminal says it's compacting until it says it's done", () => {
  const spin = '\r\x1b[K✻ Compacting conversation… (esc to interrupt · 3s)';
  assert.equal(compactingIn(`› /compact\n${spin}`), true);
  assert.equal(compactingIn(`${spin}\r\x1b[K⎿  Compacted (ctrl+o to see full summary)\n› `), false);
  assert.equal(compactingIn(`${spin}\r\x1b[K✻ Conversation compacted (ctrl+o for history)\n› `), false, 'said the other way round');
  assert.equal(compactingIn(`⎿  Compacted (ctrl+o to see full summary)\n› /compact\n${spin}`), true, 'an older one, then a new one running');
  assert.equal(compactingIn('› fix the build\n✻ Thinking…'), false);
});

test('a read that says the same keeps the meter objects it had', () => {
  const prev = { context: ctx(80_000), compactions: [{ n: 4, before: 152_345, trigger: 'manual', at: 1 }], limit: undefined };
  const same = keepMeter(prev, { context: ctx(80_000), compactions: [{ n: 4, before: 152_345, trigger: 'manual', at: 1 }] });
  assert.equal(same.context, prev.context);
  assert.equal(same.compactions, prev.compactions);
  assert.equal(same.limit, undefined);
  const next = { context: ctx(81_000), compactions: prev.compactions, limit: { text: 'limit', at: 2 } };
  const moved = keepMeter(prev, next);
  assert.equal(moved.context, next.context);
  assert.equal(moved.limit, next.limit);
});
