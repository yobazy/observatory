import test from 'node:test';
import assert from 'node:assert/strict';
import { getState, projectAgents, projectWorktrees, setState, sortedProjects, threadListedUnder } from '../src/nebula/store.ts';
import { placeSnapshot } from '../src/nebula/remote.ts';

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

test('a project on both machines is listed once, with both machines\' threads under it', () => {
  load();
  const s = getState();
  assert.deepEqual(sortedProjects(s).map((p) => p.id), ['p1', 'p2', 'q2']);
  assert.deepEqual(projectWorktrees(s, 'p1').map((w) => w.id), ['w1', 'v1'], "pc's checkout after the Mac's");
  assert.deepEqual(projectAgents(s, 'p1').map((a) => a.id).sort(), ['a1', 'b1']);
});

test("opening pc's thread in a shared project opens the project it's listed under", () => {
  load();
  setState({ selectedProject: 'q1', selectedSession: { Agent: 'b1' } });
  assert.equal(getState().selectedProject, 'p1');
});

test('the machine filter narrows projects and the threads under them', () => {
  load();
  setState({ machineFilter: 'pc' });
  let s = getState();
  assert.deepEqual(sortedProjects(s).map((p) => p.id), ['p1', 'q2'], "pc's own, and the Mac's it shares");
  assert.deepEqual(projectAgents(s, 'p1').map((a) => a.id), ['b1']);
  setState({ machineFilter: 'here' });
  s = getState();
  assert.deepEqual(sortedProjects(s).map((p) => p.id), ['p1', 'p2']);
  assert.deepEqual(projectWorktrees(s, 'p1').map((w) => w.id), ['w1']);
});

test('a filter for a machine no longer set up shows everything', () => {
  load();
  setState({ machineFilter: 'studio' });
  assert.equal(sortedProjects(getState()).length, 3);
});

test('opening a thread the filter hides shows every machine again', () => {
  load();
  setState({ machineFilter: 'here' });
  setState({ selectedSession: { Agent: 'b2' } });
  assert.equal(getState().machineFilter, null);
  setState({ machineFilter: 'pc' });
  setState({ selectedSession: { Agent: 'b1' } });
  assert.equal(getState().machineFilter, 'pc', 'a thread it shows keeps it');
});

test("pc's thread in a shared project is listed under this Mac's project, so Active finds it", () => {
  load();
  const s = getState();
  assert.equal(threadListedUnder(s, s.agents.b1), 'p1');
  assert.equal(threadListedUnder(s, s.agents.b2), 'q2', 'a project only pc has stays its own');
  assert.equal(threadListedUnder(s, s.agents.a1), 'p1');
});
