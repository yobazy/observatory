import test from 'node:test';
import assert from 'node:assert/strict';
import {
  durationWords,
  editorUrl,
  failureLine,
  healthLine,
  runLine,
  settingsLine,
  spanWords,
  startWords,
} from '../src/nebula/n8n.ts';

// The Pipelines page's and Settings › n8n's words for an n8n instance
// (S145), and the one link into n8n's editor.

const at = (y, mo, d, h, mi, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();
const NOW = at(2026, 12, 16, 9, 20, 30);
const iso = (t) => new Date(t).toISOString();

test('editorUrl("https://h/", "w1", "e9") opens that run in n8n\'s editor', () => {
  assert.equal(editorUrl('https://h/', 'w1', 'e9'), 'https://h/workflow/w1/executions/e9');
  assert.equal(editorUrl('https://pc.example.ts.net:5678/n8n', 'a b', '12'), 'https://pc.example.ts.net:5678/n8n/workflow/a%20b/executions/12');
});

test('a run lasts "4.2 s", "12 s", "1 min 5 s" or "1 h 2 min"', () => {
  assert.equal(durationWords(4200), '4.2 s');
  assert.equal(durationWords(380), '0.4 s');
  assert.equal(durationWords(12_400), '12 s');
  assert.equal(durationWords(65_000), '1 min 5 s');
  assert.equal(durationWords(120_000), '2 min');
  assert.equal(durationWords(3_720_000), '1 h 2 min');
});

test('a run starts "today", "yesterday" or on its date, on the device clock', () => {
  assert.equal(startWords(iso(at(2026, 12, 16, 9, 14)), NOW, true), 'today 09:14');
  assert.equal(startWords(iso(at(2026, 12, 16, 9, 14)), NOW, false), 'today 9:14 AM');
  assert.equal(startWords(iso(at(2026, 12, 15, 18, 2)), NOW, false), 'yesterday 6:02 PM');
  assert.equal(startWords(iso(at(2026, 12, 12, 0, 5)), NOW, true), 'Dec 12 00:05');
  assert.equal(startWords(null, NOW, true), 'not started');
});

test("a run's line says how it went, when it started and how long it took or has run", () => {
  const done = { id: '1', status: 'success', startedAt: iso(at(2026, 12, 16, 9, 14)), stoppedAt: null, durationMs: 4200 };
  assert.equal(runLine(done, NOW, true), 'Succeeded · today 09:14 · 4.2 s');
  const going = { id: '2', status: 'running', startedAt: iso(NOW - 12_000), stoppedAt: null, durationMs: null };
  assert.equal(runLine(going, NOW, true), 'Running · today 09:20 · running 12 s');
  const crashed = { id: '3', status: 'crashed', startedAt: iso(at(2026, 12, 16, 8, 0)), stoppedAt: null, durationMs: null };
  assert.equal(runLine(crashed, NOW, true), 'Crashed · today 08:00');
});

test('a failed run says the node it stopped at and its error, and a crashed one with nothing says so', () => {
  const base = { id: '1', startedAt: null, stoppedAt: null, durationMs: null };
  assert.equal(
    failureLine({ ...base, status: 'error', failedNode: 'Fetch feed', error: 'The service refused the connection' }),
    'Failed at Fetch feed: The service refused the connection',
  );
  assert.equal(failureLine({ ...base, status: 'error', error: 'Timed out' }), 'Failed: Timed out');
  assert.equal(failureLine({ ...base, status: 'crashed' }), 'Crashed, with no details from n8n');
  assert.equal(failureLine({ ...base, status: 'success', failedNode: 'x', error: 'y' }), null);
});

const snap = (over) => ({ id: 'pc', baseUrl: 'https://pc.example.ts.net', health: 'ok', checkedAt: NOW - 30_000, readAt: NOW - 30_000, retryAt: null, workflows: [], ...over });

test("the page's header says each health in its own words", () => {
  assert.equal(healthLine(null, NOW, true), 'Reading n8n…');
  assert.equal(healthLine(snap(), NOW, true), 'Connected · checked 30 s ago');
  assert.equal(healthLine(snap({ checkedAt: NOW - 1_000 }), NOW, true), 'Connected · checked just now');
  assert.equal(healthLine(snap({ health: 'bad_key' }), NOW, true), 'Key refused, replace it in Settings');
  assert.equal(healthLine(snap({ health: 'unreachable', readAt: null, retryAt: NOW + 8_000 }), NOW, true), "Can't reach n8n · retrying in 8 s");
  assert.equal(
    healthLine(snap({ health: 'stale', readAt: at(2026, 12, 16, 14, 2), retryAt: NOW + 30_000 }), NOW, true),
    'Showing 14:02, last read failed · retrying in 30 s',
  );
});

test("Settings › n8n's sentence names the host, the workflows and when it was checked", () => {
  const inst = { id: 'pc', baseUrl: 'https://pc.example.ts.net', addedAt: 0, health: 'ok', checkedAt: NOW - 60_000 };
  const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `w${i}`, name: 'w', on: true, hasWebhook: false, executions: [] }));
  assert.equal(settingsLine(null, null, NOW), 'Not connected to n8n; connect it to see your pipelines.');
  assert.equal(
    settingsLine(inst, snap({ checkedAt: NOW - 60_000, workflows: twelve }), NOW),
    'Connected to pc.example.ts.net · 12 workflows · checked 1 min ago',
  );
  assert.equal(settingsLine(inst, null, NOW), 'Connected to pc.example.ts.net · checked 1 min ago');
  assert.equal(settingsLine({ ...inst, health: 'bad_key' }, null, NOW), 'pc.example.ts.net refused the key; replace it below.');
  assert.equal(settingsLine(inst, snap({ health: 'unreachable', readAt: null }), NOW), "Can't reach pc.example.ts.net · checked 30 s ago");
});

test('a span reads in seconds, minutes, hours or days', () => {
  assert.deepEqual([spanWords(-5), spanWords(59_000), spanWords(90_000), spanWords(7_200_000), spanWords(3 * 86_400_000)], ['0 s', '59 s', '2 min', '2 h', '3 days']);
});
