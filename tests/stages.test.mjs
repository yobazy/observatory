import test from 'node:test';
import assert from 'node:assert/strict';
import { columns, filterCards, prWord, stageCards, tagsOn } from '../src/nebula/stages.ts';

const H = 3600_000;
const DAY = 24 * H;
const now = 100 * DAY;
const staleMs = 7 * DAY;

const wt = (id, o = {}) => ({ id, project_id: 'shop', branch: id, is_main: false, ...o });
const thread = (id, worktree_id, status, o = {}) => ({
  id,
  worktree_id,
  name: id,
  status,
  unseen: false,
  archived: false,
  status_changed_at: now - H,
  ...o,
});
const pr = (o = {}) => ({ number: 7, url: '', title: 't', state: 'open', checks: 'none', review: null, conflicts: false, ...o });
const board = (worktrees, threads, prs = {}, o = {}) =>
  Object.fromEntries(stageCards({ worktrees, threads, prs, lastCommit: {}, staleMs, now, ...o }).map((c) => [c.worktree, c.stage]));

test('a thread waiting on you or finished unread is Needs you, a working one is Working', () => {
  const stages = board(
    [wt('ask'), wt('unread'), wt('run'), wt('read')],
    [
      thread('a', 'ask', 'needs_feedback'),
      thread('b', 'unread', 'finished', { unseen: true }),
      thread('c', 'run', 'running'),
      thread('d', 'read', 'finished'),
    ],
  );
  // A finished thread you've read, with no PR yet, is still under way.
  assert.deepEqual(stages, { ask: 'needs', unread: 'needs', run: 'working', read: 'working' });
});

test('an open PR is in review while checks run or fail, changes are asked, it conflicts or is a draft', () => {
  const ids = ['pending', 'failing', 'changes', 'conflicts', 'draft', 'unreviewed'];
  const stages = board(
    ids.map((id) => wt(id)),
    [],
    {
      pending: pr({ checks: 'pending', review: 'approved' }),
      failing: pr({ checks: 'failing' }),
      changes: pr({ checks: 'passing', review: 'changes' }),
      conflicts: pr({ checks: 'passing', conflicts: true }),
      draft: pr({ state: 'draft', checks: 'passing' }),
      unreviewed: pr({ review: 'required' }),
    },
  );
  assert.deepEqual(stages, Object.fromEntries(ids.map((id) => [id, 'review'])));
});

test('an open PR approved, or green with no changes asked, is Ready', () => {
  const stages = board([wt('approved'), wt('green'), wt('both')], [], {
    approved: pr({ review: 'approved' }),
    green: pr({ checks: 'passing', review: 'required' }),
    both: pr({ checks: 'passing', review: 'approved' }),
  });
  assert.deepEqual(stages, { approved: 'ready', green: 'ready', both: 'ready' });
});

test('a merged or closed PR is Merged', () => {
  const stages = board([wt('m'), wt('c')], [thread('a', 'm', 'finished')], { m: pr({ state: 'merged' }), c: pr({ state: 'closed' }) });
  assert.deepEqual(stages, { m: 'merged', c: 'merged' });
});

test("nothing for the stale days is Quiet, unless it's ready, merged or someone's on it", () => {
  const old = now - 8 * DAY;
  const stages = board(
    [wt('idle'), wt('review'), wt('ready'), wt('merged'), wt('waiting'), wt('fresh'), wt('commit')],
    [
      thread('a', 'idle', 'finished', { status_changed_at: old }),
      thread('b', 'review', 'finished', { status_changed_at: old }),
      thread('c', 'ready', 'finished', { status_changed_at: old }),
      thread('d', 'merged', 'finished', { status_changed_at: old }),
      thread('e', 'waiting', 'needs_feedback', { status_changed_at: old }),
      thread('f', 'fresh', 'finished', { status_changed_at: now - 6 * DAY }),
      thread('g', 'commit', 'finished', { status_changed_at: old }),
    ],
    { review: pr({ checks: 'pending' }), ready: pr({ review: 'approved' }), merged: pr({ state: 'merged' }) },
    // A commit a day ago is something happening.
    { lastCommit: { commit: now - DAY } },
  );
  assert.deepEqual(stages, {
    idle: 'quiet',
    review: 'quiet',
    ready: 'ready',
    merged: 'merged',
    waiting: 'needs',
    fresh: 'working',
    commit: 'working',
  });
});

test('a branch with several threads takes the most urgent, and its card speaks for that thread', () => {
  const cards = stageCards({
    worktrees: [wt('b'), wt('m')],
    threads: [
      thread('done', 'b', 'finished', { status_changed_at: now - 1000 }),
      thread('busy', 'b', 'running', { status_changed_at: now - 5000 }),
      thread('ask', 'b', 'needs_feedback', { status_changed_at: now - 9000 }),
      thread('gone', 'b', 'needs_feedback', { archived: true }),
      thread('run', 'm', 'running'),
    ],
    // A thread at work trumps a merged PR; one asking you trumps everything.
    prs: { b: pr({ state: 'merged' }), m: pr({ state: 'merged' }) },
    lastCommit: {},
    staleMs,
    now,
  });
  assert.deepEqual(
    cards.map((c) => [c.worktree, c.stage, c.thread?.id, c.threads, c.since]),
    [
      ['b', 'needs', 'ask', 3, now - 1000],
      ['m', 'working', 'run', 1, now - H],
    ],
  );
});

test('a thread at its usage limit waits on you; a stalled one has finished', () => {
  const stages = board(
    [wt('limit'), wt('stall'), wt('stall-read')],
    [
      thread('a', 'limit', 'running'),
      thread('b', 'stall', 'running', { unseen: true }),
      thread('c', 'stall-read', 'running'),
    ],
    {},
    { held: new Set(['a']), stalled: new Set(['b', 'c']) },
  );
  assert.deepEqual(stages, { limit: 'needs', stall: 'needs', 'stall-read': 'working' });
  const card = stageCards({ worktrees: [wt('stall-read')], threads: [thread('c', 'stall-read', 'running')], prs: {}, lastCommit: {}, stalled: new Set(['c']), staleMs, now })[0];
  assert.equal(card.idle, true);
});

test("the main checkout isn't listed", () => {
  const cards = stageCards({
    worktrees: [wt('main', { is_main: true }), wt('feature')],
    threads: [thread('a', 'main', 'needs_feedback')],
    prs: {},
    lastCommit: {},
    staleMs,
    now,
  });
  assert.deepEqual(
    cards.map((c) => c.worktree),
    ['feature'],
  );
});

test('the filter narrows by project and by any thread tag, and a twin is listed under its project', () => {
  const cards = stageCards({
    worktrees: [wt('a'), wt('b', { project_id: 'blog' }), wt('c', { project_id: 'shop-on-pc' })],
    threads: [thread('1', 'a', 'running', { tags: ['ui'] }), thread('2', 'a', 'finished', { tags: ['bug'] }), thread('3', 'b', 'running', { tags: ['bug'] })],
    prs: {},
    lastCommit: {},
    listedAs: (id) => (id === 'shop-on-pc' ? 'shop' : id),
    staleMs,
    now,
  });
  const ids = (f) => filterCards(cards, f).map((c) => c.worktree);
  assert.deepEqual(ids({ project: 'shop' }), ['a', 'c']);
  assert.deepEqual(ids({ tag: 'bug' }), ['a', 'b']);
  assert.deepEqual(ids({ project: 'shop', tag: 'bug' }), ['a']);
  assert.deepEqual(ids({}), ['a', 'b', 'c']);
  assert.deepEqual(tagsOn(cards), ['bug', 'ui']);
});

test('columns put the longest waiting first in Needs you and the latest first elsewhere', () => {
  const card = (worktree, stage, since) => ({ worktree, branch: worktree, stage, since });
  const cols = columns([card('w1', 'working', 1), card('w2', 'working', 3), card('n1', 'needs', 5), card('n2', 'needs', 2), card('q', 'quiet', 0)]);
  assert.deepEqual(
    Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, v.map((c) => c.worktree)])),
    { working: ['w2', 'w1'], needs: ['n2', 'n1'], review: [], ready: [], merged: [], quiet: ['q'] },
  );
});

test("a card's PR reads as the one thing that matters most", () => {
  assert.equal(prWord(pr({ checks: 'failing', review: 'changes' })), 'checks failing');
  assert.equal(prWord(pr({ checks: 'passing', review: 'changes' })), 'changes asked');
  assert.equal(prWord(pr({ checks: 'passing', review: 'approved', conflicts: true })), 'conflicts');
  assert.equal(prWord(pr({ checks: 'passing', review: 'approved' })), 'approved');
  assert.equal(prWord(pr({ checks: 'passing' })), 'checks pass');
  assert.equal(prWord(pr({ state: 'draft', checks: 'failing' })), 'draft');
  assert.equal(prWord(pr({ state: 'merged' })), 'merged');
  assert.equal(prWord(pr()), 'awaiting review');
});
