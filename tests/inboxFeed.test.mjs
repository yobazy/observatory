import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { awayAgents, feedGroups, feedTime, inboxFeed } from '../src/nebula/inboxFeed.ts';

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

test('a question left open is asked after the prompts, and keeps its place there once read', () => {
  const asks = agent('asks', 'finished', 500);
  const rows = inboxFeed([asks, agent('prompt', 'needs_feedback', 100)], [], [{ agent: asks, at: 600 }]);
  assert.deepEqual(ids(rows), ['waiting:prompt', 'waiting:asks']);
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

test('the feed groups under days, waiting first, keeping its order', () => {
  // Noon on Thursday 10 December 2026, this machine's time; weeks start Monday.
  const now = new Date(2026, 11, 10, 12, 0).getTime();
  const on = (day, hour) => new Date(2026, 11, day, hour, 0).getTime();
  const rows = [
    { agent: agent('asks', 'needs_feedback', 0), kind: 'waiting', at: on(1, 9) },
    { agent: agent('a', 'finished', 0), kind: 'finished', at: on(10, 0) },
    { agent: agent('b', 'finished', 0), kind: 'followup', at: on(9, 23) },
    { agent: agent('c', 'finished', 0), kind: 'followup', at: on(9, 0) },
    { agent: agent('d', 'finished', 0), kind: 'followup', at: on(7, 0) },
    { agent: agent('e', 'finished', 0), kind: 'followup', at: on(6, 23) },
  ];
  const groups = feedGroups(rows, now, 1).map((g) => `${g.key}:${g.rows.map((r) => r.agent.id).join(',')}`);
  assert.deepEqual(groups, ['waiting:asks', 'today:a', 'yesterday:b,c', 'week:d', 'earlier:e']);
});

test('on a Monday nothing is earlier this week, and a Sunday start keeps the weekend in it', () => {
  // Noon on Monday 14 December 2026.
  const monday = new Date(2026, 11, 14, 12, 0).getTime();
  const sat = { agent: agent('sat', 'finished', 0), kind: 'followup', at: new Date(2026, 11, 12, 10, 0).getTime() };
  assert.deepEqual(feedGroups([sat], monday, 1).map((g) => g.key), ['earlier']);
  // Tuesday 15th with weeks from Sunday: Saturday is last week, Sunday this one.
  const tuesday = new Date(2026, 11, 15, 12, 0).getTime();
  const sun = { agent: agent('sun', 'finished', 0), kind: 'followup', at: new Date(2026, 11, 13, 10, 0).getTime() };
  assert.deepEqual(feedGroups([sun, sat], tuesday, 0).map((g) => `${g.key}:${g.rows[0].agent.id}`), ['week:sun', 'earlier:sat']);
});

test('a feed with nothing waiting starts at its first day', () => {
  const now = new Date(2026, 11, 10, 12, 0).getTime();
  const groups = feedGroups([{ agent: agent('x', 'finished', 0), kind: 'finished', at: now - 60_000 }], now);
  assert.deepEqual(groups.map((g) => g.key), ['today']);
});

test("a row's time says what its heading leaves out", () => {
  const at = new Date(2026, 11, 9, 22, 31).getTime();
  const ago = () => '14h';
  assert.equal(feedTime('today', at, ago, 'en-GB'), '14h');
  assert.equal(feedTime('waiting', at, ago, 'en-GB'), '14h');
  assert.equal(feedTime('yesterday', at, ago, 'en-GB'), '22:31');
  assert.equal(feedTime('week', at, ago, 'en-GB'), 'Wed');
  assert.equal(feedTime('earlier', at, ago, 'en-GB'), '9 Dec');
});

test("the Inbox's rows have the thread controls every other list has", () => {
  const feed = readFileSync(new URL('../src/components/InboxFeed.tsx', import.meta.url), 'utf8');
  for (const control of ['onContextMenu=', 'threadRowKey(', 'activeClick(']) assert.ok(feed.includes(control), control);
});
