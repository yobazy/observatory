import test from 'node:test';
import assert from 'node:assert/strict';
import { failingFirst, inOrder } from '../src/nebula/pipelineFailures.ts';
import { blockedNow, GIVE_UP_MS, matchRun, newerUnderWay, settle, shownOn, THROW_HOLD_MS } from '../src/nebula/pendingRuns.ts';

// A retry or Run now started from the app (S147), followed through reads of
// n8n until its run finishes, or given up on after a minute; and a switch's
// On/Off while it's thrown.

const CLICK = Date.parse('2026-12-16T12:00:00.000Z');
const S = 1000;
const iso = (t) => new Date(t).toISOString();

function run(id, status, startedAt, extra = {}) {
  const done = !['running', 'waiting', 'new'].includes(status);
  return { id, status, startedAt: iso(startedAt), stoppedAt: done ? iso(startedAt + 2 * S) : null, durationMs: done ? 2000 : null, ...extra };
}
const wf = (id, executions) => ({ id, name: id, on: true, hasWebhook: false, executions });
const snap = (workflows) => ({ id: 'pc', baseUrl: 'https://pc:5678', health: 'ok', checkedAt: CLICK, readAt: CLICK, retryAt: null, workflows });

const RETRY = { workflowId: 'A', kind: 'retry', of: 'e41', executionId: 'e42', at: CLICK };
const failedBefore = run('e41', 'error', CLICK - 600 * S);
const state = (s) => [s.pending.map((p) => p.executionId), s.done.map((d) => [d.run.executionId, d.execution.status]), s.gaveUp.map((p) => p.executionId)];

test('a pending retry e42 with a read that has no e42 yet is still pending', () => {
  const s = settle([RETRY], snap([wf('A', [failedBefore])]), CLICK + 3 * S);
  assert.deepEqual(state(s), [['e42'], [], []]);
  // Nor before the first read.
  assert.deepEqual(state(settle([RETRY], null, CLICK + 3 * S)), [['e42'], [], []]);
});

test('with e42 running it is pending; with e42 a success it is settled', () => {
  const running = settle([RETRY], snap([wf('A', [run('e42', 'running', CLICK + S), failedBefore])]), CLICK + 6 * S);
  assert.deepEqual(state(running), [['e42'], [], []]);
  const ok = settle([RETRY], snap([wf('A', [run('e42', 'success', CLICK + S), failedBefore])]), CLICK + 9 * S);
  assert.deepEqual(state(ok), [[], [['e42', 'success']], []]);
  // A retry that fails again is settled too: its row shows the failure.
  const again = settle([RETRY], snap([wf('A', [run('e42', 'error', CLICK + S), failedBefore])]), CLICK + 9 * S);
  assert.deepEqual(state(again), [[], [['e42', 'error']], []]);
});

test('61 s after the click with e42 still running, it is given up on', () => {
  const at60 = settle([RETRY], snap([wf('A', [run('e42', 'running', CLICK + S)])]), CLICK + GIVE_UP_MS);
  assert.deepEqual(state(at60), [['e42'], [], []]);
  const at61 = settle([RETRY], snap([wf('A', [run('e42', 'running', CLICK + S)])]), CLICK + 61 * S);
  assert.deepEqual(state(at61), [[], [], ['e42']]);
  // Given up with nothing read for it at all, too.
  assert.deepEqual(state(settle([RETRY], snap([]), CLICK + 61 * S)), [[], [], ['e42']]);
});

test('a webhook run is settled by the first run of that workflow started after the click', () => {
  const hook = { workflowId: 'A', kind: 'run', executionId: null, at: CLICK };
  // Before the click, and another workflow's run after it: neither is it.
  const before = snap([wf('A', [run('e40', 'success', CLICK - 120 * S)]), wf('B', [run('b9', 'success', CLICK + S)])]);
  assert.deepEqual(state(settle([hook], before, CLICK + 3 * S)), [[null], [], []]);

  // Its first run after the click, still going: matched, and followed by id.
  const started = snap([wf('A', [run('e44', 'running', CLICK + 4 * S), run('e43', 'running', CLICK + S), run('e40', 'success', CLICK - 120 * S)])]);
  const s = settle([hook], started, CLICK + 6 * S);
  assert.deepEqual(state(s), [['e43'], [], []]);
  assert.equal(matchRun(hook, started.workflows[0]).id, 'e43');

  const finished = snap([wf('A', [run('e44', 'running', CLICK + 4 * S), run('e43', 'success', CLICK + S)])]);
  assert.deepEqual(state(settle(s.pending, finished, CLICK + 9 * S)), [[], [['e43', 'success']], []]);
});

test('a thrown switch shows its way until n8n agrees and a read shows it, then the read', () => {
  const off = wf('A', []);
  off.on = false;
  assert.equal(shownOn(off, undefined, CLICK), false);
  assert.equal(shownOn(off, { on: true, doneAt: null }, CLICK), true);
  // n8n agreed; the read still says off: on, for a while.
  assert.equal(shownOn(off, { on: true, doneAt: CLICK }, CLICK + 5 * S), true);
  assert.equal(shownOn(off, { on: true, doneAt: CLICK }, CLICK + THROW_HOLD_MS + S), false);
  assert.equal(shownOn({ ...off, on: true }, { on: true, doneAt: CLICK }, CLICK + S), true);
});

test('why Run now is off holds only while the workflow is as it was', () => {
  const b = { reason: 'no webhook', hasWebhook: false, on: true };
  assert.equal(blockedNow(b, wf('A', [])), 'no webhook');
  assert.equal(blockedNow(b, { ...wf('A', []), hasWebhook: true }), null);
  assert.equal(blockedNow(b, { ...wf('A', []), on: false }), null);
  assert.equal(blockedNow(undefined, wf('A', [])), null);
});

test('a read leaves the rows where they were, and a new workflow goes last', () => {
  const [ok, bad] = [run('1', 'success', CLICK), run('2', 'error', CLICK)];
  const order = failingFirst([wf('A', [ok]), wf('B', [bad])]);
  assert.deepEqual(order, ['B', 'A']);
  assert.deepEqual(inOrder([wf('N', [bad]), wf('A', [bad]), wf('B', [ok])], order).map((w) => w.id), ['B', 'A', 'N']);
});

test("a failed run can't be retried while a newer one is under way", () => {
  const busy = wf('A', [run('e42', 'running', CLICK), failedBefore, run('e40', 'running', CLICK - 900 * S)]);
  assert.equal(newerUnderWay(busy, failedBefore, [], []), true);
  const idle = wf('A', [run('e42', 'success', CLICK), failedBefore, run('e40', 'running', CLICK - 900 * S)]);
  // An older one hanging doesn't count, nor another workflow's.
  assert.equal(newerUnderWay(idle, failedBefore, [{ ...RETRY, workflowId: 'B' }], ['run:B']), false);
  // Asked for here, before n8n lists it.
  assert.equal(newerUnderWay(idle, failedBefore, [], ['run:A']), true);
  assert.equal(newerUnderWay(idle, failedBefore, [{ workflowId: 'A', kind: 'run', of: null, executionId: null, at: CLICK }], []), true);
});
