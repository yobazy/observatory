import test from 'node:test';
import assert from 'node:assert/strict';
import { counts, groups, pipelinesShown, projectChoices, readPagePrefs, rows, writePagePrefs } from '../src/nebula/threadsPage.ts';

const MIN = 60_000;
const NOW = 1_000_000_000;

function agent(id, worktree_id, name, status, ago, extra = {}) {
  return {
    id, worktree_id, name, status,
    archived: false, archived_at: 0, unseen: false,
    status_changed_at: NOW - ago * MIN,
    kind: 'claude', custom_harness: null, model: null, effort: null, session_id: null,
    cloud_session_id: null, issue_url: null, role: 'worker', sort_order: 0, alive: true, recent_prompts: [],
    ...extra,
  };
}

const pr = (number, state) => ({ kind: 'found', at: 0, pr: { number, state, url: `https://x/pull/${number}` } });

// Two projects, storefront and billing, on this Mac and on pc. pc's copy of
// storefront (pc-p0) is listed as this Mac's (p0).
function store(threads) {
  return {
    threads,
    projects: { p0: { id: 'p0', name: 'storefront' }, p1: { id: 'p1', name: 'billing' }, 'pc-p0': { id: 'pc-p0', name: 'storefront' } },
    worktrees: {
      w0: { project_id: 'p0', branch: 'main' },
      w1: { project_id: 'p0', branch: 'cart-sync' },
      w2: { project_id: 'p1', branch: 'webhooks' },
      'pc-w0': { project_id: 'pc-p0', branch: 'nightly-reindex' },
    },
    machineOf: { 'pc-w0': 'pc', 'pc-p0': 'pc', pc1: 'pc', pc2: 'pc' },
    prs: { w1: pr(12, 'open'), w2: pr(30, 'merged') },
    twins: new Map([['pc-p0', 'p0']]),
  };
}

const mixed = () =>
  store([
    agent('a1', 'w0', 'Search Synonyms', 'running', 1),
    agent('a2', 'w1', 'Cart Sync', 'needs_feedback', 4),
    agent('a3', 'w1', 'Retry Backoff', 'finished', 12, { unseen: true }),
    agent('a4', 'w2', 'Invoice Webhooks', 'running', 2),
    agent('a5', 'w2', 'Weekly Invoices', 'terminated', 45),
    agent('a6', 'w0', 'Old Spike', 'finished', 60 * 24, { archived: true, archived_at: NOW - 30 * MIN }),
    agent('pc1', 'pc-w0', 'Nightly Reindex', 'running', 3),
    agent('pc2', 'pc-w0', 'GPU Thumbs', 'needs_feedback', 6),
  ]);

const names = (list) => list.map((r) => r.agent.name);

test('the Active tab lists every unarchived thread across projects and machines, waiting ones first, then newest', () => {
  assert.deepEqual(names(rows(mixed(), 'active', 'activity', { project: null })), [
    'Cart Sync', 'GPU Thumbs',
    'Search Synonyms', 'Invoice Webhooks', 'Nightly Reindex', 'Retry Backoff', 'Weekly Invoices',
  ]);
});

test('the Needs you tab lists only threads waiting on you, from both machines', () => {
  assert.deepEqual(names(rows(mixed(), 'needs', 'activity', { project: null })), ['Cart Sync', 'GPU Thumbs']);
});

test('a finished thread with a question open, or at its limit, is under Needs you and not under Done', () => {
  const s = store([agent('q', 'w0', 'Asks', 'finished', 1), agent('l', 'w1', 'At Its Limit', 'finished', 2), agent('d', 'w2', 'Over', 'finished', 3)]);
  s.extras = (a) => ({ standing: { q: 'needs', l: 'limit' }[a.id] ?? null });
  assert.deepEqual(names(rows(s, 'needs', 'activity', { project: null })), ['Asks', 'At Its Limit']);
  assert.deepEqual(names(rows(s, 'done', 'activity', { project: null })), ['Over']);
  const n = counts(s, { project: null });
  assert.deepEqual([n.needs, n.done, n.active], [2, 1, 3]);
});

test("a piece of work says its reviewer's limit, and its builder's question before that, in one tab", () => {
  const work = (status, standing) => {
    const s = store([agent('b', 'w0', 'Cart Sync', status, 1), agent('r', 'w0', 'Review Cart Sync', 'finished', 2)]);
    const group = { key: 'b', worktree: 'w0', builder: 'b', reviewers: ['r'] };
    s.groups = new Map([['b', group], ['r', group]]);
    s.extras = (a) => ({ standing: standing[a.id] ?? null });
    return ['needs', 'working', 'done'].flatMap((tab) => rows(s, tab, 'activity', { project: null }).map((r) => `${tab}: ${r.word}`));
  };
  assert.deepEqual(work('finished', { r: 'limit' }), ['needs: Limit reached']);
  assert.deepEqual(work('running', { r: 'limit' }), ['needs: Limit reached']);
  assert.deepEqual(work('finished', { b: 'needs', r: 'limit' }), ['needs: Needs you']);
  assert.deepEqual(work('finished', {}), ['done: Done']);
});

test('the Archived tab lists only archived threads, by when they were archived', () => {
  const s = mixed();
  s.threads.push(agent('a7', 'w2', 'Older Archive', 'finished', 10, { archived: true, archived_at: NOW - 90 * MIN }));
  assert.deepEqual(names(rows(s, 'archived', 'activity', { project: null })), ['Old Spike', 'Older Archive']);
});

test('a project filter keeps its threads, its copy on another machine included', () => {
  assert.deepEqual(names(rows(mixed(), 'active', 'activity', { project: 'p0' })), [
    'Cart Sync', 'GPU Thumbs', 'Search Synonyms', 'Nightly Reindex', 'Retry Backoff',
  ]);
  assert.deepEqual(names(rows(mixed(), 'active', 'activity', { project: 'p1' })), ['Invoice Webhooks', 'Weekly Invoices']);
});

test('sorting by machine puts this Mac first, then each machine, waiting ones still on top', () => {
  assert.deepEqual(
    rows(mixed(), 'active', 'machine', { project: null }).map((r) => `${r.agent.name}@${r.machine ?? 'here'}`),
    ['Cart Sync@here', 'GPU Thumbs@pc', 'Search Synonyms@here', 'Invoice Webhooks@here', 'Retry Backoff@here', 'Weekly Invoices@here', 'Nightly Reindex@pc'],
  );
});

test('sorting by status goes failed, working, ready for review, done', () => {
  assert.deepEqual(
    rows(mixed(), 'active', 'status', { project: null }).map((r) => `${r.agent.name}:${r.word}`),
    ['Cart Sync:Needs you', 'GPU Thumbs:Needs you', 'Weekly Invoices:Failed', 'Search Synonyms:Working', 'Invoice Webhooks:Working', 'Nightly Reindex:Working', 'Retry Backoff:Ready for review'],
  );
});

test('sorting by name, project, branch and pull request', () => {
  const s = mixed();
  const f = { project: null };
  assert.deepEqual(names(rows(s, 'working', 'name', f)), ['Invoice Webhooks', 'Nightly Reindex', 'Search Synonyms']);
  assert.deepEqual(names(rows(s, 'active', 'project', f)), [
    'Cart Sync', 'GPU Thumbs', 'Invoice Webhooks', 'Weekly Invoices', 'Search Synonyms', 'Nightly Reindex', 'Retry Backoff',
  ]);
  assert.deepEqual(names(rows(s, 'working', 'branch', f)), ['Search Synonyms', 'Nightly Reindex', 'Invoice Webhooks']);
  assert.deepEqual(
    rows(s, 'active', 'pr', f).map((r) => `${r.agent.name}#${r.pr?.number ?? '-'}`),
    ['Cart Sync#12', 'GPU Thumbs#-', 'Retry Backoff#12', 'Invoice Webhooks#30', 'Weekly Invoices#30', 'Search Synonyms#-', 'Nightly Reindex#-'],
  );
});

test('Working holds only running threads, Done only unarchived finished ones newest first, and the counts match', () => {
  const s = store([
    agent('r1', 'w0', 'Running Here', 'running', 5),
    agent('r2', 'w2', 'Running Billing', 'running', 1),
    agent('u1', 'w1', 'Finished Unread', 'finished', 20, { unseen: true }),
    agent('s1', 'w2', 'Finished Seen', 'finished', 3),
    agent('s2', 'w0', 'Finished Long Ago', 'finished', 300),
    agent('f1', 'w0', 'Failed Here', 'terminated', 4),
    agent('x1', 'w0', 'Archived Finished', 'finished', 2, { archived: true, archived_at: NOW - MIN }),
    agent('x2', 'w2', 'Archived Running', 'running', 1, { archived: true, archived_at: NOW - MIN }),
  ]);
  const f = { project: null };
  assert.deepEqual(names(rows(s, 'working', 'activity', f)), ['Running Billing', 'Running Here']);
  const done = rows(s, 'done', 'activity', f);
  assert.deepEqual(names(done), ['Finished Seen', 'Finished Unread', 'Finished Long Ago']);
  assert.deepEqual(done.map((r) => r.agent.unseen), [false, true, false]);
  assert.deepEqual(counts(s, f), { active: 6, needs: 0, working: 2, done: 3, archived: 2 });
  assert.deepEqual(counts(s, { project: 'p1' }), { active: 2, needs: 0, working: 1, done: 1, archived: 1 });
});

test('two waiting threads and two failing workflows: Needs you counts 4, and the pipelines list under no project', () => {
  const failure = (workflowId, name) => ({ workflowId, name, count: 1, orMore: false, latestId: `${workflowId}-e1`, status: 'error', at: NOW });
  const s = {
    ...store([
      agent('w1', 'w0', 'Waiting Here', 'needs_feedback', 2),
      agent('w2', 'w2', 'Waiting Billing', 'needs_feedback', 9),
      agent('r1', 'w0', 'Running Here', 'running', 1),
    ]),
    pipelines: [failure('A', 'Ingest RSS feeds'), failure('B', 'Summarise with Ollama')],
  };
  assert.deepEqual(counts(s, { project: null }), { active: 3, needs: 4, working: 1, done: 0, archived: 0 });
  assert.deepEqual(pipelinesShown(s, { project: null }).map((f) => f.name), ['Ingest RSS feeds', 'Summarise with Ollama']);
  // One project picked: its threads, and no pipelines.
  assert.equal(counts(s, { project: 'p1' }).needs, 1);
  assert.deepEqual(pipelinesShown(s, { project: 'p1' }), []);
});

test('a tab splits into Needs you, then Earlier, and one kind is one group', () => {
  const g = groups(rows(mixed(), 'active', 'activity', { project: null }));
  assert.deepEqual(g.map((x) => `${x.title}:${x.rows.length}`), ['Needs you:2', 'Earlier:5']);
  assert.deepEqual(groups(rows(mixed(), 'working', 'activity', { project: null })).map((x) => x.title), ['Earlier']);
});

test('the project filter offers each project with a thread once, by name', () => {
  assert.deepEqual(projectChoices(mixed()), [
    { id: 'p1', name: 'billing', count: 2 },
    { id: 'p0', name: 'storefront', count: 6 },
  ]);
});

test('the last tab and sort are remembered, and a broken or unknown record opens on Active by last activity', () => {
  assert.deepEqual(readPagePrefs(writePagePrefs({ tab: 'done', sort: 'machine' })), { tab: 'done', sort: 'machine' });
  assert.deepEqual(readPagePrefs(null), { tab: 'active', sort: 'activity' });
  assert.deepEqual(readPagePrefs('{oops'), { tab: 'active', sort: 'activity' });
  assert.deepEqual(readPagePrefs('{"tab":"everything","sort":"vibes"}'), { tab: 'active', sort: 'activity' });
});
