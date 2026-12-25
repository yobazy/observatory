import test from 'node:test';
import assert from 'node:assert/strict';

const { evaluate, GRACE_MS } = await import('../src/nebula/cleanupPolicy.ts');
const { pruned } = await import('../src/nebula/prune.ts');

const NOW = 2_000_000_000_000;
const OLD = NOW - 40 * 24 * 60 * 60_000;

const git = (over = {}) => ({
  branch: 'b', head: 'h1', upstream: 'origin/b', upstreamGone: false, ahead: 0, behind: 0,
  staged: 0, unstaged: 0, untracked: 0, conflicted: 0, insertions: 0, deletions: 0,
  baseAhead: 1, lastCommit: { subject: 'x', time: OLD / 1000 }, ...over,
});
const merged = (head = 'h1') => ({ kind: 'found', pr: { number: 7, state: 'merged', headOid: head }, at: NOW });
const agent = (id, wt, over = {}) => ({ id, worktree_id: wt, status: 'finished', status_changed_at: OLD, archived: false, alive: false, ...over });

function state(over = {}) {
  return {
    loaded: true,
    worktrees: {
      main: { id: 'main', project_id: 'p', path: '/r/shop', branch: 'main', is_main: true },
      w1: { id: 'w1', project_id: 'p', path: '/r/shop-wt/fix', branch: 'fix', is_main: false },
    },
    agents: { a1: agent('a1', 'w1') },
    git: { main: git(), w1: git() },
    prs: { w1: merged() },
    ...over,
  };
}

const one = (s) => evaluate(s, NOW);

test('a merged worktree at the merged commit may go; the main checkout is never listed', () => {
  assert.deepEqual(one(state()), [{ worktreeId: 'w1', branch: 'fix', keep: null, head: 'h1' }]);
});

test('merged at another commit, or git that can\'t be read, is no match', () => {
  assert.deepEqual(one(state({ prs: { w1: merged('h0') } })), []);
  assert.deepEqual(one(state({ git: { w1: { error: 'boom' } } })), []);
  assert.deepEqual(one(state({ prs: {} })), []);
});

test('every protection keeps it, with the reason', () => {
  const keep = (over) => one(state(over))[0]?.keep;
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { status: 'running' }) } }), 'a thread there is still open');
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { alive: true }) } }), 'a thread there is still open');
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { status_changed_at: NOW - GRACE_MS + 1 }) } }), 'it was worked on in the last hour');
  assert.equal(one({ ...state(), pinned: { w1: ['a1'] } })[0].keep, 'a thread there is pinned');
  assert.equal(keep({ git: { w1: git({ unstaged: 1 }) } }), 'it has uncommitted changes');
  // New files are git's to judge right before removal (cleanup.rs): the app's own are in every worktree.
  assert.equal(keep({ git: { w1: git({ untracked: 1 }) } }), null);
  // An archived thread doesn't keep it.
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { archived: true, status: 'running' }) } }), null);
});

test('nothing before the first snapshot', () => {
  assert.deepEqual(one(state({ loaded: false })), []);
});

test('parkKeep entries for threads nebula deleted are pruned', () => {
  const s = { loaded: true, agents: { a1: {} }, worktrees: {}, projects: {} };
  assert.deepEqual(pruned(s, { parkKeep: { a1: 5, gone: 6 } }).parkKeep, { a1: 5 });
});
