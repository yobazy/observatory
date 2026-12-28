import test from 'node:test';
import assert from 'node:assert/strict';
import { projectOfSession, sessionFor } from '../src/nebula/focus.ts';
import { getState, setState } from '../src/nebula/store.ts';
import { HERE, placeSnapshot } from '../src/nebula/remote.ts';

const project = (id, repo_path) => ({ id, name: repo_path.split('/').pop(), repo_path, sort_order: 0 });
const worktree = (id, project_id, path) => ({ id, project_id, path, branch: 'main', is_main: true, sort_order: 0 });
const agent = (id, worktree_id, status_changed_at) => ({ id, worktree_id, name: id, status: 'finished', session_id: null, archived: false, unseen: false, status_changed_at, recent_prompts: [] });

/** `shop` on this Mac (p1) and on pc (q1), listed as one; `render` on pc alone. */
function load(machineFilter = null) {
  const empty = { projects: {}, worktrees: {}, agents: {}, terminals: {}, machineOf: {} };
  const mac = { projects: [project('p1', '/Users/me/shop')], worktrees: [worktree('w1', 'p1', '/Users/me/shop')], agents: [agent('a1', 'w1', 5)], terminals: [] };
  const pc = {
    projects: [project('q1', '/home/me/shop'), project('q2', '/home/me/render')],
    worktrees: [worktree('v1', 'q1', '/home/me/shop'), worktree('v2', 'q2', '/home/me/render')],
    agents: [agent('b1', 'v1', 9), agent('b2', 'v2', 1)],
    terminals: [],
  };
  const link = { url: 'https://pc.example.ts.net:7443', state: 'connected', since: null, reason: null, loaded: true };
  setState({ ...placeSnapshot(placeSnapshot(empty, null, mac), 'pc', pc), hubs: { pc: link }, machineFilter, selectedProject: null, selectedSession: null, preview: null, prefs: {} });
}

test("another machine's thread in a shared project belongs to the project it opens, so the first click keeps it", () => {
  load();
  setState({ selectedProject: 'q1', selectedSession: { Agent: 'b1' } });
  const s = getState();
  assert.equal(s.selectedProject, 'p1');
  assert.equal(projectOfSession(s, s.selectedSession), s.selectedProject);
});

const browser = { files: [{ kind: 'web', path: 'observatory:browser-1', page: { url: 'http://localhost:5173/' } }], active: 0 };

test('picking a thread closes the browser covering it, even when picking the open thread again', () => {
  load();
  setState({ selectedProject: 'p1', selectedSession: { Agent: 'a1' } });
  setState({ preview: browser });
  setState({ selectedProject: 'q1', selectedSession: { Agent: 'b1' } });
  assert.equal(getState().preview, null);
  setState({ preview: browser });
  setState({ selectedSession: { Agent: 'b1' } });
  assert.equal(getState().preview, null, 'a second click reveals the same thread');
});

test('restoring a thread with its browser and refreshing the list both keep the browser open', () => {
  load();
  setState({ selectedProject: 'p1', selectedSession: { Agent: 'a1' }, preview: browser });
  assert.equal(getState().preview, browser);
  const { snapshots, selectedSession } = getState();
  setState({ snapshots: snapshots + 1, selectedSession });
  assert.equal(getState().preview, browser);
});

test('picking a thread leaves a file in front of a background browser tab alone', () => {
  load();
  const preview = { files: [...browser.files, { kind: 'image', path: '/tmp/cart.png' }], active: 1 };
  setState({ selectedSession: { Agent: 'a1' }, preview });
  setState({ selectedSession: { Agent: 'b1' } });
  assert.equal(getState().preview, preview);
});

test('a project on one machine keeps its own threads', () => {
  load();
  const s = getState();
  assert.equal(projectOfSession(s, { Agent: 'b2' }), 'q2');
  assert.equal(projectOfSession(s, { Agent: 'gone' }), null);
});

test("arriving in a shared project brings back the thread last open there, on either machine", () => {
  load();
  assert.deepEqual(sessionFor(getState(), 'p1', { p1: { Agent: 'b1' } }), { Agent: 'b1' });
  assert.deepEqual(sessionFor(getState(), 'p1', { p1: { Agent: 'a1' } }), { Agent: 'a1' });
  assert.deepEqual(sessionFor(getState(), 'p1', {}), { Agent: 'b1' }, 'else the most recently active');
});

test('a machine filter keeps the other machines\' threads from being opened, which would drop it', () => {
  load(HERE);
  assert.equal(getState().machineFilter, HERE);
  assert.deepEqual(sessionFor(getState(), 'p1', { p1: { Agent: 'b1' } }), { Agent: 'a1' });
});
