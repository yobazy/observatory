import test from 'node:test';
import assert from 'node:assert/strict';
import { awayAgents, inboxFeed } from '../src/nebula/inboxFeed.ts';

const agent = (id, status, at, more = {}) => ({ id, status, status_changed_at: at, archived: false, unseen: false, ...more });
const ids = (rows) => rows.map((r) => `${r.kind}:${r.agent.id}`);

test('waiting threads come first, then the rest, each newest first', () => {
  const rows = inboxFeed(
    [agent('w-old', 'needs_feedback', 100), agent('w-new', 'needs_feedback', 300)],
    [agent('done', 'finished', 250, { unseen: true })],
    [{ agent: agent('flag', 'finished', 50), at: 400 }],
  );
  assert.deepEqual(ids(rows), ['waiting:w-new', 'waiting:w-old', 'followup:flag', 'finished:done']);
});

test('a thread shows once, as the most urgent thing it is', () => {
  const both = agent('both', 'finished', 200, { unseen: true });
  const asking = agent('asking', 'needs_feedback', 300);
  const rows = inboxFeed([asking], [both], [
    { agent: both, at: 210 },
    { agent: asking, at: 100 },
  ]);
  assert.deepEqual(ids(rows), ['waiting:asking', 'finished:both']);
});

test('a flagged thread waiting on you is left to the waiting rows; an archived one stays flagged', () => {
  const rows = inboxFeed([], [], [
    { agent: agent('asks', 'needs_feedback', 10), at: 20 },
    { agent: agent('gone', 'needs_feedback', 10, { archived: true }), at: 30 },
  ]);
  assert.deepEqual(ids(rows), ['followup:gone']);
});

test('away means unseen, finished or failed, since you left, and not archived', () => {
  const all = [
    agent('new', 'finished', 500, { unseen: true }),
    agent('failed', 'terminated', 600, { unseen: true }),
    agent('seen', 'finished', 500),
    agent('before', 'finished', 100, { unseen: true }),
    agent('working', 'running', 500, { unseen: true }),
    agent('archived', 'finished', 500, { unseen: true, archived: true }),
  ];
  assert.deepEqual(awayAgents(all, 400).map((a) => a.id), ['new', 'failed']);
  assert.deepEqual(awayAgents(all, null), []);
});
