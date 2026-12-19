import test from 'node:test';
import assert from 'node:assert/strict';
import { askFor, goneWorktrees, otherCheckouts, stillGone, sweptNote } from '../src/nebula/sweep.ts';

const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
const state = (over = {}) => ({
  loaded: true,
  projects: byId([
    { id: 'shop', repo_path: '/code/shop' },
    { id: 'pc-blog', repo_path: '/data/blog' },
  ]),
  worktrees: byId([
    { id: 'main', project_id: 'shop', path: '/code/shop', branch: 'main', is_main: true },
    { id: 'fix', project_id: 'shop', path: '/code/shop-worktrees/fix', branch: 'fix', is_main: false },
    { id: 'pc-new', project_id: 'pc-blog', path: '/data/blog-worktrees/new', branch: 'new', is_main: false },
  ]),
  agents: byId([
    { id: 'a1', worktree_id: 'fix' },
    { id: 'a2', worktree_id: 'fix', archived: true },
    { id: 'a3', worktree_id: 'main' },
    { id: 'p1', worktree_id: 'pc-new' },
  ]),
  machineOf: { 'pc-blog': 'pc', 'pc-new': 'pc', p1: 'pc' },
  hubs: { pc: { state: 'connected', loaded: true } },
  ...over,
});
const without = (s, ...ids) => ({ ...s, worktrees: Object.fromEntries(Object.entries(s.worktrees).filter(([id]) => !ids.includes(id))) });

test('a worktree that went is swept on its own machine, with every thread it had', () => {
  const was = state();
  assert.deepEqual(goneWorktrees(was, without(was, 'fix')), [
    { machine: null, branch: 'fix', worktree: '/code/shop-worktrees/fix', repo: '/code/shop', agents: ['a1', 'a2'] },
  ]);
  assert.deepEqual(goneWorktrees(was, without(was, 'pc-new')).map((a) => [a.machine, a.agents]), [['pc', ['p1']]]);
  assert.deepEqual(goneWorktrees(was, was), []);
  assert.equal(askFor(was, 'main'), null, 'never the main checkout');
});

test('a machine that dropped off, or left Settings, has nothing swept', () => {
  const was = state();
  const gone = without(was, 'pc-new');
  assert.deepEqual(goneWorktrees(was, { ...gone, hubs: { pc: { state: 'unreachable', loaded: true } } }), []);
  assert.deepEqual(goneWorktrees(was, { ...gone, hubs: {} }), []);
  // This machine's own daemon not answering yet.
  assert.deepEqual(goneWorktrees(was, { ...without(was, 'fix'), loaded: false }), []);
  const [ask] = goneWorktrees(was, gone);
  assert.equal(stillGone(ask, { ...gone, hubs: { pc: { state: 'connecting', loaded: true } } }), null, 'dropped a moment later');
});

test('a worktree made again at the same path, or a thread that moved, is left out', () => {
  const was = state();
  const now = without(was, 'fix');
  const [ask] = goneWorktrees(was, now);
  const again = { ...now, worktrees: { ...now.worktrees, fix2: { id: 'fix2', project_id: 'shop', path: ask.worktree, branch: 'fix' } } };
  assert.equal(stillGone(ask, again), null);
  const moved = { ...now, agents: { ...now.agents, a1: { id: 'a1', worktree_id: 'main' } } };
  assert.deepEqual(stillGone(ask, moved).agents, ['a2']);
});

test("every other checkout on that machine is named as not its own", () => {
  const was = state();
  const now = without(was, 'fix');
  const [ask] = goneWorktrees(was, now);
  assert.deepEqual(otherCheckouts(now, ask), ['/code/shop']);
  assert.deepEqual(otherCheckouts(was, askFor(was, 'pc-new')), ['/data/blog']);
});

test('the note says what was stopped and freed, and nothing when nothing was', () => {
  const gb = (n) => `${n} GB`;
  const r = { stopped: [{ pid: 1, name: 'vite', ports: [4477] }, { pid: 2, name: 'watcher', ports: [] }], freed: 11, kept: null };
  assert.equal(sweptNote(r, { branch: 'fix', machine: 'pc' }, gb), 'Stopped vite on :4477, watcher and freed 11 GB, left by fix on pc');
  assert.equal(sweptNote({ stopped: [], freed: 11, kept: null }, { branch: 'fix', machine: null }, gb), 'Freed 11 GB, left by fix');
  assert.equal(sweptNote({ stopped: [], freed: 0, kept: 'x' }, { branch: 'fix', machine: null }, gb), null);
});
