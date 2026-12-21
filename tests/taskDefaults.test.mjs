import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetKinds, lastUsed, openingKind, opensFresh, rememberUsed } from '../src/nebula/taskDefaults.ts';
import { taskBranch } from '../src/nebula/branches.ts';
import { careRows, careWords, startWords, whereRows, whereWords, NEW_WORKTREE, FAN_OUT } from '../src/nebula/runLine.ts';

function store(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}
const KEY = 'observatory.taskDefaults';

test("a project's next task opens on the agent and the kind of checkout its last one used", () => {
  const s = store();
  rememberUsed('shop', { kind: 'codex', fresh: true }, s, 1000);
  assert.deepEqual(lastUsed('shop', s), { kind: 'codex', fresh: true, at: 1000 });
  assert.equal(lastUsed('blog', s), null);
  assert.equal(openingKind(lastUsed('shop', s), ['claude', 'codex'], 'claude'), 'codex');
  assert.equal(opensFresh(lastUsed('shop', s), false), true);
});

test('a task opened from one checkout leaves where the next one starts as it was', () => {
  const s = store();
  rememberUsed('shop', { kind: 'claude', fresh: true }, s, 1);
  rememberUsed('shop', { kind: 'codex' }, s, 2);
  assert.deepEqual(lastUsed('shop', s), { kind: 'codex', fresh: true, at: 2 });
});

test('an agent turned off since falls back to the default; nothing kept follows the setting', () => {
  assert.equal(openingKind({ kind: 'cursor', at: 1 }, ['claude', 'codex'], 'claude'), 'claude');
  assert.equal(openingKind(null, ['claude', 'codex'], 'codex'), 'codex');
  assert.equal(opensFresh(null, true), true);
  assert.equal(opensFresh(null, undefined), false);
  assert.equal(opensFresh({ fresh: false, at: 1 }, true), false);
  assert.equal(opensFresh({ kind: 'codex', at: 1 }, true), true);
});

test('Make default clears each project\'s agent and keeps where it starts', () => {
  const s = store();
  rememberUsed('shop', { kind: 'codex', fresh: true }, s, 1);
  rememberUsed('blog', { kind: 'cursor', fresh: false }, s, 2);
  forgetKinds(s);
  assert.deepEqual(lastUsed('shop', s), { kind: undefined, fresh: true, at: 1 });
  assert.deepEqual(lastUsed('blog', s), { kind: undefined, fresh: false, at: 2 });
});

test('a broken or hand-edited record reads as nothing kept, and the next write mends it', () => {
  for (const bad of ['{nope', '[]', '"x"', 'null']) {
    const s = store({ [KEY]: bad });
    assert.equal(lastUsed('shop', s), null);
    rememberUsed('shop', { kind: 'claude' }, s, 5);
    assert.deepEqual(JSON.parse(s.data[KEY]), { shop: { kind: 'claude', at: 5 } });
  }
  const odd = store({ [KEY]: JSON.stringify({ shop: { kind: 7, fresh: 'yes', at: 'x' }, blog: 'main' }) });
  assert.deepEqual(lastUsed('shop', odd), { kind: undefined, fresh: undefined, at: 0 });
  assert.equal(lastUsed('blog', odd), null);
});

test('only the 200 projects used most recently are kept, and a full store loses nothing but the note', () => {
  const s = store();
  for (let i = 0; i < 205; i++) rememberUsed(`p${i}`, { kind: 'claude' }, s, i);
  const kept = Object.keys(JSON.parse(s.data[KEY]));
  assert.equal(kept.length, 200);
  assert.equal(lastUsed('p4', s), null);
  assert.equal(lastUsed('p5', s).at, 5);
  const full = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  assert.doesNotThrow(() => rememberUsed('shop', { kind: 'claude' }, full, 1));
  assert.doesNotThrow(() => rememberUsed('', { kind: 'claude' }, s, 1));
});

test("a task's branch is its first telling words, without the filler", () => {
  assert.equal(taskBranch('Fix the login redirect loop when the session cookie has expired'), 'fix-login-redirect-loop');
  assert.equal(taskBranch('Add dark mode to the settings page'), 'add-dark-mode-settings');
  assert.equal(taskBranch('Please can you rename `getUser()` → fetchUser, everywhere!'), 'rename-getuser-fetchuser-everywhere');
  assert.equal(taskBranch('re-index nightly\nand then report'), 're-index-nightly-report');
});

test('a task of only filler keeps its words; a long word is cut, and a name stops before it runs long', () => {
  assert.equal(taskBranch('do it'), 'do-it');
  assert.equal(taskBranch('to be or'), 'to-be-or');
  assert.equal(taskBranch('x'.repeat(60)), 'x'.repeat(40));
  assert.equal(taskBranch('internationalisation localisation accessibility compatibility'), 'internationalisation-localisation');
});

test('a branch already there gets the next free number', () => {
  assert.equal(taskBranch('Fix login', ['fix-login', 'main']), 'fix-login-2');
  assert.equal(taskBranch('Fix login', ['fix-login', 'fix-login-2']), 'fix-login-3');
});

test('a task with nothing to name it by is named for when it started, or not at all without a time', () => {
  const at = new Date(2026, 11, 21, 9, 5);
  assert.equal(taskBranch('', [], at), 'task-1221-0905');
  assert.equal(taskBranch('  ¿?  ', ['task-1221-0905'], at), 'task-1221-0905-2');
  assert.equal(taskBranch(''), '');
  assert.equal(taskBranch('Fix login', [], at), 'fix-login');
});

const trees = [
  { id: 'w2', branch: 'cart-sync', is_main: false },
  { id: 'w1', branch: 'main', is_main: true },
  { id: 'w3', branch: 'nightly', is_main: false },
];

test('the checkout menu keeps the main checkout and a new worktree on top of the worktrees already there', () => {
  assert.deepEqual(whereRows(trees), [
    { id: 'w1', label: 'main (main checkout)' },
    { id: NEW_WORKTREE, label: 'A new worktree', separated: true },
    { id: FAN_OUT, label: 'Several new worktrees, to compare' },
    { id: 'w2', label: 'cart-sync', separated: true },
    { id: 'w3', label: 'nightly', separated: false },
  ]);
  assert.deepEqual(whereRows([]), [
    { id: NEW_WORKTREE, label: 'A new worktree', separated: false },
    { id: FAN_OUT, label: 'Several new worktrees, to compare' },
  ]);
});

test('the run line names the checkout, the care a thread will really get, and how many attempts start', () => {
  assert.equal(whereWords('w2', trees), 'cart-sync');
  assert.equal(whereWords('w1', trees), 'the main checkout');
  assert.equal(whereWords('w1', [{ id: 'w1', branch: 'release-2', is_main: true }]), 'the main checkout (release-2)');
  assert.equal(whereWords(NEW_WORKTREE, trees), 'a new worktree');
  assert.equal(whereWords(FAN_OUT, trees), 'several new worktrees');
  assert.equal(careWords(null, { level: 'careful' }), 'Careful');
  assert.equal(careWords('quick', { level: 'careful' }), 'Quick');
  assert.deepEqual(careRows({ level: 'standard', from: 'project' }).map((c) => c.label), ['Quick', "Standard (the project's default)", 'Careful']);
  assert.equal(startWords(false, 0), 'Start task');
  assert.equal(startWords(true, 1), 'Start 1 attempt');
  assert.equal(startWords(true, 3), 'Start 3 attempts');
});
