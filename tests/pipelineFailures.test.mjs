import test from 'node:test';
import assert from 'node:assert/strict';
import { dismiss, failureWords, needsYou, readDismissed, sinceFor, toNotify } from '../src/nebula/pipelineFailures.ts';

// A failed pipeline run that needs you (S146): rows folded per workflow,
// gone once it succeeds again or you dismiss it, and the notifications a
// new read earns.

const MIN = 60_000;
const NOW = Date.parse('2026-12-16T12:00:00.000Z');
const iso = (t) => new Date(t).toISOString();

/** A run `ago` minutes ago, newest first in a workflow's list. */
function run(id, status, ago, extra = {}) {
  const t = NOW - ago * MIN;
  const done = !['running', 'waiting', 'new'].includes(status);
  return { id, status, startedAt: iso(t - 2000), stoppedAt: done ? iso(t) : null, durationMs: done ? 2000 : null, ...extra };
}

const wf = (id, name, executions) => ({ id, name, on: true, hasWebhook: false, executions });
const snap = (workflows, extra = {}) => ({ id: 'pc', baseUrl: 'https://pc:5678', health: 'ok', checkedAt: NOW, readAt: NOW, retryAt: null, workflows, ...extra });
const LONG_AGO = 0;

// A: fail, fail, fail (newest first). B: success, then fail.
const A3 = () => wf('A', 'Ingest RSS feeds', [
  run('a3', 'error', 5, { failedNode: 'Fetch feed', error: 'The service refused the connection' }),
  run('a2', 'error', 65),
  run('a1', 'crashed', 125),
]);
const B1 = () => wf('B', 'Summarise with Ollama', [run('b2', 'error', 30, { failedNode: 'Ollama', error: 'model not found' }), run('b1', 'success', 90)]);

const brief = (rows) => rows.map((r) => [r.workflowId, r.count, r.latestId]);

test('runs fail, fail, fail for A and success, fail for B: A\'s row reads ×3 and B\'s ×1, newest failure first', () => {
  const rows = needsYou(snap([B1(), A3()]), {}, LONG_AGO);
  assert.deepEqual(brief(rows), [['A', 3, 'a3'], ['B', 1, 'b2']]);
  assert.equal(failureWords(rows[0]), 'failed ×3 · Fetch feed: The service refused the connection');
  assert.equal(failureWords(rows[1]), 'failed ×1 · Ollama: model not found');
  assert.equal(rows[0].node, 'Fetch feed');
  assert.equal(rows[0].at, NOW - 5 * MIN);
});

test('A then succeeds, through a retry: A has no row', () => {
  const a = A3();
  a.executions.unshift(run('a4', 'success', 1, { retryOf: 'a3' }));
  assert.deepEqual(brief(needsYou(snap([a, B1()]), {}, LONG_AGO)), [['B', 1, 'b2']]);
  // A plain success, not a retry, clears it the same.
  const plain = A3();
  plain.executions.unshift(run('a4', 'success', 1));
  assert.deepEqual(brief(needsYou(snap([plain]), {}, LONG_AGO)), []);
});

test('a canceled run last keeps the earlier verdict: failing stays failing, fine stays fine', () => {
  const a = A3();
  a.executions.unshift(run('a4', 'canceled', 1));
  assert.deepEqual(brief(needsYou(snap([a]), {}, LONG_AGO)), [['A', 3, 'a3']]);
  const ok = wf('C', 'Nightly store', [run('c2', 'canceled', 1), run('c1', 'success', 60)]);
  assert.deepEqual(brief(needsYou(snap([ok]), {}, LONG_AGO)), []);
});

test('a run under way doesn\'t clear a failure, and five failures read with no success read ×5+', () => {
  const a = A3();
  a.executions.unshift(run('a4', 'running', 0));
  assert.deepEqual(brief(needsYou(snap([a]), {}, LONG_AGO)), [['A', 3, 'a3']]);
  const five = wf('D', 'Old CSV import', [1, 2, 3, 4, 5].map((n) => run(`d${n}`, 'error', n)));
  const [row] = needsYou(snap([five]), {}, LONG_AGO);
  assert.equal(failureWords(row), 'failed ×5+');
});

test('a crashed run with no node or error reads "crashed ×1"', () => {
  const [row] = needsYou(snap([wf('E', 'Crashy', [run('e1', 'crashed', 3)])]), {}, LONG_AGO);
  assert.equal(failureWords(row), 'crashed ×1');
});

test('B dismissed: no row; a newer failure of B brings it back with ×2', () => {
  const dismissed = dismiss({}, 'B', 'b2');
  assert.deepEqual(brief(needsYou(snap([B1()]), dismissed, LONG_AGO)), []);
  const b = B1();
  b.executions.unshift(run('b3', 'error', 2, { failedNode: 'Ollama', error: 'timeout' }));
  assert.deepEqual(brief(needsYou(snap([b]), dismissed, LONG_AGO)), [['B', 2, 'b3']]);
});

test('dismissals read back from localStorage, and a broken record is none', () => {
  assert.deepEqual(readDismissed(JSON.stringify(dismiss({ A: 'a1' }, 'B', 'b2'))), { A: 'a1', B: 'b2' });
  assert.deepEqual(readDismissed('{"A": 7, "B": "b2"}'), { B: 'b2' });
  assert.deepEqual(readDismissed('not json'), {});
  assert.deepEqual(readDismissed('[1,2]'), {});
  assert.deepEqual(readDismissed(null), {});
});

test('at connect, only failures from the last 24 h show', () => {
  const old = wf('F', 'Weekly export', [run('f1', 'error', 3 * 24 * 60)]);
  const since = sinceFor(NOW - 60 * MIN);
  assert.deepEqual(brief(needsYou(snap([old, B1()]), {}, since)), [['B', 1, 'b2']]);
  assert.equal(since, NOW - 25 * 60 * MIN);
});

test('no instance read yet: nothing needs you', () => {
  assert.deepEqual(needsYou(null, {}, LONG_AGO), []);
});

const titles = (list) => list.map((n) => [n.workflowId, n.executionId, n.title]);

test('a poll adding two failures of A and one of B: two notifications, one per workflow, for its newest', () => {
  const before = snap([wf('A', 'Ingest RSS feeds', [run('a1', 'success', 60)]), wf('B', 'Summarise with Ollama', [run('b1', 'success', 90)])]);
  const after = snap([
    wf('A', 'Ingest RSS feeds', [run('a3', 'error', 1, { failedNode: 'Fetch feed', error: 'refused' }), run('a2', 'error', 2), run('a1', 'success', 60)]),
    wf('B', 'Summarise with Ollama', [run('b2', 'crashed', 1), run('b1', 'success', 90)]),
  ]);
  const sent = toNotify(before, after, NOW, false);
  assert.deepEqual(titles(sent), [['A', 'a3', 'Ingest RSS feeds failed at Fetch feed'], ['B', 'b2', 'Summarise with Ollama crashed']]);
  assert.equal(sent[0].body, 'refused\n2 failures in a row');
  // The same read again: nothing new.
  assert.deepEqual(toNotify(after, after, NOW, false), []);
  // In quiet hours: none, and the rows are still there.
  assert.deepEqual(toNotify(before, after, NOW, true), []);
  assert.deepEqual(brief(needsYou(after, {}, LONG_AGO)), [['A', 2, 'a3'], ['B', 1, 'b2']]);
});

test('no notifications for failures already there at connect or launch, or once the workflow succeeded again', () => {
  const failing = snap([A3()]);
  assert.deepEqual(toNotify(undefined, failing, NOW, false), []);
  // The read before had no data (a refused key, then replaced).
  assert.deepEqual(toNotify(snap([], { readAt: null, health: 'bad_key' }), failing, NOW, false), []);
  // A failure then a success, both new in one poll: nothing failing, no banner.
  const before = snap([wf('A', 'Ingest RSS feeds', [run('a1', 'success', 60)])]);
  const after = snap([wf('A', 'Ingest RSS feeds', [run('a3', 'success', 1), run('a2', 'error', 2), run('a1', 'success', 60)])]);
  assert.deepEqual(toNotify(before, after, NOW, false), []);
});

test('a run seen running, then failed, is news; one that failed a day ago isn\'t', () => {
  const before = snap([wf('A', 'Ingest RSS feeds', [run('a2', 'running', 0), run('a1', 'success', 60)])]);
  const after = snap([wf('A', 'Ingest RSS feeds', [run('a2', 'error', 0), run('a1', 'success', 60)])]);
  assert.deepEqual(titles(toNotify(before, after, NOW, false)), [['A', 'a2', 'Ingest RSS feeds failed']]);
  const stale = snap([wf('G', 'Back from archive', [run('g1', 'error', 25 * 60)])]);
  assert.deepEqual(toNotify(before, stale, NOW, false), []);
});
