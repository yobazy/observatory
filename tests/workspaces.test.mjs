import test from 'node:test';
import assert from 'node:assert/strict';
import {
  byRecent, canJoin, joined, keepTasks, left, made, missing, newId, progress, projectOf, putBack, readOpened, renamed, resumesAt,
  stepAbout, stepAdded, stepDone, stepGone, stepMoved, stepSaid, ungrouped, workspaceOf, workspacesIn,
} from '../src/nebula/workspaces.ts';
import { workspaceWriter } from '../src/nebula/workspaceWrite.ts';

const ws = (id, over = {}) => ({ id, name: id, machine: null, repo: '/r/shop', threads: [], plan: [], at: 1, ...over });
const agent = (id, over = {}) => ({ id, worktree_id: 'here', archived: false, status_changed_at: 1, ...over });

/** The same repo path on this machine and on pc, and another project here. */
const world = (agents = []) => ({
  loaded: true,
  projects: { p1: { id: 'p1', repo_path: '/r/shop' }, p2: { id: 'p2', repo_path: '/r/shop' }, p3: { id: 'p3', repo_path: '/r/blog' } },
  worktrees: { here: { id: 'here', project_id: 'p1' }, pc: { id: 'pc', project_id: 'p2' }, blog: { id: 'blog', project_id: 'p3' } },
  agents: Object.fromEntries(agents.map((a) => [a.id, a])),
  machineOf: { p2: 'pc', pc: 'pc' },
  hubs: { pc: { loaded: true } },
});

// ---- identity ----

test('a workspace takes threads of its own project on its own machine only, though pc has a repo at the same path', () => {
  const s = world();
  const here = { machine: null, repo: '/r/shop' };
  assert.equal(canJoin(s, here, agent('a')), true);
  assert.equal(canJoin(s, here, agent('b', { worktree_id: 'pc' })), false);
  assert.equal(canJoin(s, here, agent('c', { worktree_id: 'blog' })), false);
  assert.equal(canJoin(s, { machine: 'pc', repo: '/r/shop' }, agent('b', { worktree_id: 'pc' })), true);
  assert.equal(canJoin(s, here, agent('d', { worktree_id: 'deleted' })), false);
  assert.equal(projectOf(s, { machine: 'pc', repo: '/r/shop' }).id, 'p2');
  assert.equal(projectOf(s, { machine: 'mini', repo: '/r/shop' }), undefined);
});

test('two made in the same millisecond get ids of their own', () => {
  assert.equal(newId('w', 36, []), 'w10');
  assert.equal(newId('w', 36, ['w10', 'w10-1']), 'w10-2');
});

// ---- threads ----

test('a thread put in one workspace leaves the other, and its steps there', () => {
  const list = [ws('a', { threads: ['t1', 't2'], plan: [{ id: 's', text: 'Ship', threads: ['t1', 't2'] }] }), ws('b')];
  assert.deepEqual(joined(list, 'b', ['t1', 't1'], 9), [
    ws('a', { threads: ['t2'], plan: [{ id: 's', text: 'Ship', threads: ['t2'] }] }),
    ws('b', { threads: ['t1'], at: 9 }),
  ]);
  assert.equal(joined(list, 'gone', ['t1'], 9), list);
});

test('making one from a thread takes it out of the one it was in; a blank name makes nothing', () => {
  const list = [ws('a', { threads: ['t1'] })];
  assert.deepEqual(made(list, { id: 'n', name: '  Checkout \n redo ', machine: 'pc', repo: '/r/shop', threads: ['t1'], at: 5 }), [
    { id: 'n', name: 'Checkout redo', machine: 'pc', repo: '/r/shop', threads: ['t1'], plan: [], at: 5 },
    ws('a'),
  ]);
  assert.equal(made(list, { id: 'n', name: ' ', machine: null, repo: '/r', threads: [], at: 5 }), list);
});

test('taking a thread out drops it from the steps about it, and keeps the steps', () => {
  const list = [ws('a', { threads: ['t1'], plan: [{ id: 's', text: 'Ship', done: true, threads: ['t1'] }] })];
  assert.deepEqual(left(list, 'a', 't1', 4), [ws('a', { plan: [{ id: 's', text: 'Ship', done: true }], at: 4 })]);
});

test('Undo puts an ungrouped workspace back with its plan, but not a thread that has joined another since', () => {
  const gone = ws('a', { threads: ['t1', 't2'], plan: [{ id: 's', text: 'Ship', threads: ['t1'] }] });
  assert.deepEqual(ungrouped([gone, ws('b')], 'a'), [ws('b')]);
  assert.deepEqual(putBack([ws('b', { threads: ['t1'] })], gone), [ws('a', { threads: ['t2'], plan: [{ id: 's', text: 'Ship' }] }), ws('b', { threads: ['t1'] })]);
  assert.deepEqual(putBack([gone], gone), [gone]);
});

test('a name is changed, a blank one is not', () => {
  assert.equal(renamed([ws('a')], 'a', ' Sale ', 3)[0].name, 'Sale');
  assert.deepEqual(renamed([ws('a')], 'a', '  ', 3), [ws('a')]);
});

// ---- the plan ----

test('steps are added, ticked, unticked, reworded, moved and removed', () => {
  let list = [ws('a', { threads: ['t1'] })];
  list = stepAdded(list, 'a', ' Draft  it ', 36, ['t1', 'elsewhere']);
  list = stepAdded(list, 'a', 'Ship it', 36);
  assert.deepEqual(list[0].plan, [{ id: 's10', text: 'Draft it', threads: ['t1'] }, { id: 's10-1', text: 'Ship it' }]);
  assert.equal(stepAdded(list, 'a', '  ', 37), list);

  list = stepDone(list, 'a', 's10', true, 38);
  assert.deepEqual(progress(list[0].plan), { done: 1, all: 2, next: { id: 's10-1', text: 'Ship it' } });
  list = stepDone(list, 'a', 's10', false, 39);
  assert.deepEqual(list[0].plan[0], { id: 's10', text: 'Draft it', threads: ['t1'] });

  list = stepSaid(list, 'a', 's10-1', 'Release it', 40);
  assert.equal(stepSaid(list, 'a', 's10-1', ' ', 41), list);
  list = stepMoved(list, 'a', 's10-1', -1, 42);
  assert.deepEqual(list[0].plan.map((s) => s.text), ['Release it', 'Draft it']);
  assert.deepEqual(stepMoved(list, 'a', 's10-1', -1, 43), list);
  assert.deepEqual(stepGone(list, 'a', 's10-1', 44)[0].plan.map((s) => s.text), ['Draft it']);
});

test('a step points only at threads in its workspace', () => {
  const list = [ws('a', { threads: ['t1'], plan: [{ id: 's', text: 'Ship' }] })];
  const on = stepAbout(list, 'a', 's', 't1', true, 2);
  assert.deepEqual(on[0].plan, [{ id: 's', text: 'Ship', threads: ['t1'] }]);
  assert.deepEqual(stepAbout(on, 'a', 's', 't1', false, 3)[0].plan, [{ id: 's', text: 'Ship' }]);
  assert.deepEqual(stepAbout(list, 'a', 's', 'other', true, 2), list);
});

// ---- what's saved ----

test('a garbled file gives the workspaces that can be read, each thread in the first that lists it', () => {
  const plan = [{ id: 's', text: 'Ship', done: 'yes', threads: ['t1', 't9'] }, { id: 's', text: 'Twice' }, { text: 'no id' }, null];
  assert.deepEqual(
    workspacesIn({ workspaces: [ws('a', { threads: ['t1', 't1', 7], plan }), null, 'x', ws('a'), ws('b', { threads: ['t1', 't2'], machine: 4, at: 'now' }), ws('c', { name: ' ' }), ws('d', { repo: undefined })] }),
    [ws('a', { threads: ['t1'], plan: [{ id: 's', text: 'Ship', threads: ['t1'] }] }), ws('b', { threads: ['t2'], at: 0 })],
  );
  assert.deepEqual(workspacesIn({ workspaces: { a: 1 } }), []);
  assert.deepEqual(workspacesIn({}), []);
});

test('the threads opened last are read back, a garbled record as none', () => {
  assert.deepEqual(readOpened('{"a":{"at":5,"thread":"t"},"b":{"at":"5","thread":"t"},"c":null}'), { a: { at: 5, thread: 't' } });
  assert.deepEqual(readOpened('{nope'), {});
  assert.deepEqual(readOpened('[1]'), {});
  assert.deepEqual(readOpened(null), {});
});

// ---- going back to one ----

test('a workspace resumes on the thread open there last, else its latest, an archived one only when it has no other', () => {
  const s = world([agent('old', { status_changed_at: 1 }), agent('new', { status_changed_at: 9 }), agent('away', { archived: true, status_changed_at: 99 })]);
  const w = ws('a', { threads: ['old', 'new', 'away', 'gone'] });
  assert.equal(resumesAt(s, w, 'old').id, 'old');
  assert.equal(resumesAt(s, w, 'away').id, 'new');
  assert.equal(resumesAt(s, w).id, 'new');
  assert.equal(resumesAt(s, ws('b', { threads: ['away'] })).id, 'away');
  assert.equal(resumesAt(s, ws('c', { threads: ['gone'] })), undefined);
});

test("a thread that isn't listed is away until its own machine's threads are in, and gone after", () => {
  const s = world([agent('t1')]);
  assert.deepEqual(missing(s, ws('a', { threads: ['t1', 't2'] })), { ids: ['t2'], why: 'gone' });
  const pc = ws('b', { machine: 'pc', threads: ['t3'] });
  assert.equal(missing({ ...s, hubs: { pc: { loaded: false } } }, pc).why, 'away');
  assert.equal(missing({ ...s, hubs: {} }, pc).why, 'away');
  assert.equal(missing(s, pc).why, 'gone');
});

test('the one used last comes first, whether it was opened or changed', () => {
  const list = [ws('a', { at: 10 }), ws('b', { at: 1 }), ws('c', { at: 5 })];
  assert.deepEqual(byRecent(list, { b: { at: 20, thread: 't' } }).map((w) => w.id), ['b', 'a', 'c']);
  assert.equal(workspaceOf(list, 't'), undefined);
});

// ---- saving ----

/** A prefs file and a window holding a copy of it. */
function prefsFile(workspaces, over = {}) {
  const f = { disk: { mode: 'dark', workspaces }, held: workspaces, saves: 0 };
  f.write = workspaceWriter({
    read: async () => structuredClone(f.disk),
    held: () => f.held,
    take: (w) => void (f.held = w),
    save: async (w) => {
      f.held = w;
      f.saves++;
      f.disk = { ...f.disk, workspaces: w };
    },
    ...(typeof over === 'function' ? over(f) : over),
  });
  return f;
}

test("a change here keeps what another window saved since this one read the file", async () => {
  const f = prefsFile([ws('a')]);
  f.disk.workspaces = [ws('a', { plan: [{ id: 'theirs', text: 'Theirs' }] }), ws('phone')];
  await f.write((list) => renamed(list, 'a', 'Mine', 2));
  assert.deepEqual(f.disk.workspaces, [ws('a', { name: 'Mine', at: 2, plan: [{ id: 'theirs', text: 'Theirs' }] }), ws('phone')]);
  assert.equal(f.disk.mode, 'dark');
});

test("a file that can't be read doesn't empty the list", async () => {
  const f = prefsFile([ws('a'), ws('b')], { read: async () => ({}) });
  await f.write((list) => ungrouped(list, 'b'));
  assert.deepEqual(f.disk.workspaces, [ws('a')]);
});

test('two changes at once both land', async () => {
  const f = prefsFile([ws('a')]);
  await Promise.all([f.write((l) => stepAdded(l, 'a', 'One', 36)), f.write((l) => stepAdded(l, 'a', 'Two', 36))]);
  assert.deepEqual(f.disk.workspaces[0].plan.map((s) => [s.id, s.text]), [['s10', 'One'], ['s10-1', 'Two']]);
});

test('a change that failed to save says so, and goes with the next one', async () => {
  let full = true;
  const f = prefsFile([ws('a')], (file) => ({
    save: async (w) => {
      file.held = w;
      if (full) throw new Error('No space left');
      file.disk = { ...file.disk, workspaces: w };
    },
  }));
  await assert.rejects(f.write((l) => stepAdded(l, 'a', 'One', 36)), /No space left/);
  assert.deepEqual(f.disk.workspaces, [ws('a')]);
  full = false;
  await f.write((l) => stepAdded(l, 'a', 'Two', 37));
  assert.deepEqual(f.disk.workspaces[0].plan.map((s) => s.text), ['One', 'Two']);
});

test('a change that comes to nothing writes nothing', async () => {
  const f = prefsFile([ws('a')]);
  await f.write((l) => joined(l, 'gone', ['t'], 2));
  assert.equal(f.saves, 0);
});

test('keeping a thread checklist twice preserves manual progress and links only new steps', () => {
  const tasks = [{ content: 'Read brief', status: 'completed' }, { content: 'Draft', status: 'pending' }];
  const start = [ws('a', { threads: ['t'] })];
  const copy = keepTasks(start, 'a', 't', tasks, 12);
  const [first, second] = copy[0].plan;
  assert.equal(first.done, true);
  assert.notEqual(first.id, second.id);
  const marked = stepDone(copy, 'a', second.id, true, 13);
  const [later] = keepTasks(marked, 'a', 't', [...tasks, { content: 'Send', status: 'pending' }], 14);
  assert.deepEqual(later.plan.map(s => [s.text, !!s.done, s.threads]), [
    ['Read brief', true, ['t']], ['Draft', true, ['t']], ['Send', false, ['t']],
  ]);
  assert.deepEqual(keepTasks(marked, 'a', 'outside', tasks, 14), marked);
});

test('only a projectless chat on the same machine can be linked from outside the project', () => {
  const s = world();
  const chat = agent('chat', { worktree_id: 'blog' });
  assert.equal(canJoin(s, ws('w'), chat), false);
  s.projects.p3.repo_path = '/home/demo/.local/share/observatory/chats';
  assert.equal(canJoin(s, ws('w'), chat), true);
  assert.equal(canJoin(s, ws('w', { machine: 'pc' }), chat), false);
});
