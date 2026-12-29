import test from 'node:test';
import assert from 'node:assert/strict';
import { readyToJoin, workspaceAt, workspaceChoices } from '../src/nebula/workspaceStarts.ts';
import { newTaskBatch } from '../src/nebula/batch.ts';

const ws = (id, over = {}) => ({ id, name: id, machine: null, repo: '/r/shop', threads: [], plan: [], at: 1, ...over });
const s = {
  projects: { p1: { id: 'p1', repo_path: '/r/shop' }, p2: { id: 'p2', repo_path: '/home/r/shop' } },
  machineOf: { p2: 'pc' },
};
const choice = (machine, projectId, ready = true) => ({ machine, label: machine ?? 'This Mac', ready, projectId });
const list = [ws('here'), ws('newer', { at: 5 }), ws('there', { machine: 'pc', repo: '/home/r/shop' }), ws('blog', { repo: '/r/blog' })];
const ids = (choices) => choices.map((c) => c.workspace.id);

test("a moment's task is offered its project's workspaces on each machine that can take it, last used first", () => {
  assert.deepEqual(ids(workspaceChoices(s, list, [choice(null, 'p1'), choice('pc', 'p2')], {})), ['newer', 'here', 'there']);
  assert.deepEqual(ids(workspaceChoices(s, list, [choice(null, 'p1'), choice('pc', 'p2', false)], {})), ['newer', 'here'], 'pc is out of reach');
  assert.deepEqual(ids(workspaceChoices(s, list, [choice(null, null), choice('pc', null)], {})), [], 'the project is on neither');
});

test('a workspace holds only while the task runs on its machine', () => {
  const offered = workspaceChoices(s, list, [choice(null, 'p1'), choice('pc', 'p2')], {});
  assert.equal(workspaceAt(offered, 'there', 'pc').id, 'there');
  assert.equal(workspaceAt(offered, 'there', null), undefined);
  assert.equal(workspaceAt(offered, 'blog', null), undefined, "another project's");
  assert.equal(workspaceAt(offered, null, null), undefined);
});

test('a queued task keeps its workspace, and joins it only once its thread and checkout are listed', () => {
  const [task] = newTaskBatch({ text: 'fix', projectId: 'p1', worktreeId: 'w', workspaceId: 'here' }, {}).tasks;
  const world = { agents: { a: { worktree_id: 'w' } }, worktrees: { w: {} } };
  assert.deepEqual(readyToJoin([task], world), [], 'still waiting its turn');
  const started = { ...task, state: 'launched', agentId: 'a' };
  assert.deepEqual(readyToJoin([started], { agents: {}, worktrees: world.worktrees }), [], 'its thread is not listed yet');
  assert.deepEqual(readyToJoin([started], { ...world, worktrees: {} }), [], 'nor its checkout');
  assert.deepEqual(readyToJoin([started], world), [{ task: started, workspace: 'here', agent: 'a' }]);
  assert.deepEqual(readyToJoin([{ ...started, workspaceId: undefined }], world), []);
});
