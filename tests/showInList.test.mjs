import test from 'node:test';
import assert from 'node:assert/strict';
import { getState, projectAgents, projectWorktrees, setState, sortedProjects, threadListedUnder } from '../src/nebula/store.ts';
import { placeSnapshot } from '../src/nebula/remote.ts';
import { listPageOf, revealPatch } from '../src/nebula/showInList.ts';

const project = (id, repo_path, sort_order = 0) => ({ id, name: repo_path.split('/').pop(), repo_path, sort_order });
const worktree = (id, project_id, path, is_main = true) => ({ id, project_id, path, branch: is_main ? 'main' : 'x', is_main, sort_order: 0 });
const agent = (id, worktree_id) => ({ id, worktree_id, name: id, status: 'finished', session_id: null, archived: false, unseen: false, status_changed_at: 0, recent_prompts: [] });

function load() {
  const empty = { projects: {}, worktrees: {}, agents: {}, terminals: {}, machineOf: {} };
  const mac = {
    projects: [project('p1', '/Users/me/code/shop', 0), project('p2', '/Users/me/code/blog', 1)],
    worktrees: [worktree('w1', 'p1', '/Users/me/code/shop'), worktree('w2', 'p2', '/Users/me/code/blog')],
    agents: [agent('a1', 'w1'), agent('a2', 'w2')],
    terminals: [],
  };
  const pc = {
    projects: [project('q1', '/home/me/code/shop'), project('q2', '/home/me/code/render', 2)],
    worktrees: [worktree('v1', 'q1', '/home/me/code/shop-wt/nightly', false), worktree('v2', 'q2', '/home/me/code/render')],
    agents: [agent('b1', 'v1'), agent('b2', 'v2')],
    terminals: [],
  };
  const link = { url: 'https://pc.example.ts.net:7443', state: 'connected', since: null, reason: null, loaded: true };
  setState({
    ...placeSnapshot(placeSnapshot(empty, null, mac), 'pc', pc),
    hubs: { pc: link },
    machineFilter: null,
    selectedProject: null,
    selectedSession: null,
    prefs: {},
  });
}

test("showing a project the machine filter hides drops the filter", () => {
  load();
  setState({ machineFilter: 'here' });
  assert.deepEqual(revealPatch(getState(), 'q2', 'b2'), { selectedProject: 'q2', machineFilter: null }, "pc's own project, with This Mac picked");
  setState({ machineFilter: 'pc' });
  assert.deepEqual(revealPatch(getState(), 'p2', 'a2'), { selectedProject: 'p2', machineFilter: null }, "the Mac's own project, with pc picked");
});

test("showing a shared project keeps the filter unless it hides the thread", () => {
  load();
  setState({ machineFilter: 'pc' });
  assert.deepEqual(revealPatch(getState(), 'q1', 'b1'), { selectedProject: 'p1' }, "pc's thread, under the Mac's twin");
  assert.deepEqual(revealPatch(getState(), 'p1', 'a1'), { selectedProject: 'p1', machineFilter: null }, "the Mac's thread, which pc's filter hides");
  assert.deepEqual(revealPatch(getState(), 'p1'), { selectedProject: 'p1' }, 'a shell: the project alone');
});

test('with no machine filter, nothing is dropped', () => {
  load();
  assert.deepEqual(revealPatch(getState(), 'q2', 'b2'), { selectedProject: 'q2' });
});

test("a chat is on the Chats page, the assistant's folder on none", () => {
  assert.equal(listPageOf({ repo_path: '/Users/me/code/shop' }), 'threads');
  assert.equal(listPageOf({ repo_path: '/Users/me/.local/share/observatory/chats' }), 'chats');
  assert.equal(listPageOf({ repo_path: '/home/me/.local/share/observatory/assistant' }), null);
  assert.equal(listPageOf(undefined), null);
});
