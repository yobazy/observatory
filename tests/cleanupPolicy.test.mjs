import test from 'node:test';
import assert from 'node:assert/strict';

const { evaluate, worktreeRoot, verdictText, runsAlone, DAY_MS, GRACE_MS } = await import('../src/nebula/cleanupPolicy.ts');
const { pruned } = await import('../src/nebula/prune.ts');

const NOW = 2_000_000_000_000;
const OLD = NOW - 40 * DAY_MS;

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

const one = (s, policy = { on: true }) => evaluate(s, policy, NOW);

test('a merged worktree at the merged commit may go; the main checkout is never listed', () => {
  assert.deepEqual(one(state()), [{ worktreeId: 'w1', branch: 'fix', reason: 'merged', keep: null, head: 'h1' }]);
  assert.equal(verdictText(one(state())[0]), 'Goes: its PR merged');
});

test('merged at another commit, or the merged rule off, is no match', () => {
  assert.deepEqual(one(state({ prs: { w1: merged('h0') } })), []);
  assert.deepEqual(one(state(), { on: true, merged: false }), []);
  assert.deepEqual(one(state({ prs: {} })), []);
});

test('idle for the set days with nothing to lose may go; fewer days, or none set, no match', () => {
  const s = state({ prs: {}, git: { w1: git({ baseAhead: 0 }) } });
  assert.deepEqual(one(s, { on: true, idleDays: 30 }), [{ worktreeId: 'w1', branch: 'fix', reason: 'idle', keep: null, head: 'h1' }]);
  assert.deepEqual(one(s, { on: true, idleDays: 50 }), []);
  assert.deepEqual(one(s, { on: true }), []);
});

test('every protection keeps it, with the reason', () => {
  const keep = (over) => one(state(over))[0]?.keep;
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { status: 'running' }) } }), 'a thread there is still open');
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { alive: true }) } }), 'a thread there is still open');
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { status_changed_at: NOW - GRACE_MS + 1 }) } }), 'it was worked on in the last hour');
  assert.equal(one({ ...state(), pinned: { w1: ['a1'] } }, { on: true })[0].keep, 'a thread there is pinned');
  assert.equal(keep({ git: { w1: git({ unstaged: 1 }) } }), 'it has uncommitted changes');
  // New files are git's to judge right before removal (cleanup.rs): the app's own are in every worktree.
  assert.equal(keep({ git: { w1: git({ untracked: 1 }) } }), null);
  // Unreadable git can't prove a merge; on age alone it's still kept.
  assert.deepEqual(one(state({ git: { w1: { error: 'boom' } } })), []);
  const idle = (over) => one(state({ prs: {}, ...over }), { on: true, idleDays: 30 })[0]?.keep;
  assert.equal(idle({ git: { w1: { error: 'boom' } } }), "git couldn't read it: boom");
  assert.equal(idle({ git: {} }), "its git state isn't known yet");
  // An archived thread doesn't keep it.
  assert.equal(keep({ agents: { a1: agent('a1', 'w1', { archived: true, status: 'running' }) } }), null);
});

test('unpushed commits keep an idle worktree, but not one whose PR merged them', () => {
  const idle = (g) => one(state({ prs: {}, git: { w1: git(g) } }), { on: true, idleDays: 30 })[0]?.keep;
  assert.equal(idle({ ahead: 2 }), "it has commits that aren't pushed or merged");
  assert.equal(idle({ upstream: null, baseAhead: 3 }), "it has commits that aren't pushed or merged");
  assert.equal(idle({ upstream: null, baseAhead: 0 }), null);
  assert.equal(one(state({ git: { w1: git({ upstream: null, baseAhead: 3 }) } }))[0].keep, null);
});

test('nothing before the first snapshot', () => {
  assert.deepEqual(one(state({ loaded: false })), []);
});

test('the worktree folder is the deepest one holding every linked worktree', () => {
  assert.equal(worktreeRoot(['/r/shop-wt/fix', '/r/shop-wt/feat']), '/r/shop-wt');
  assert.equal(worktreeRoot(['/r/shop-wt/fix/']), '/r/shop-wt');
  assert.equal(worktreeRoot(['/a/x', '/b/y']), null);
  assert.equal(worktreeRoot([]), null);
});

test('it runs alone only when on and the first list was OK\'d', () => {
  assert.equal(runsAlone(undefined), false);
  assert.equal(runsAlone({ on: true }), false);
  assert.equal(runsAlone({ on: true, confirmed: true }), true);
  assert.equal(runsAlone({ confirmed: true }), false);
});

test('parkKeep entries for threads nebula deleted are pruned', () => {
  const s = { loaded: true, agents: { a1: {} }, worktrees: {}, projects: {} };
  assert.deepEqual(pruned(s, { parkKeep: { a1: 5, gone: 6 } }).parkKeep, { a1: 5 });
});
