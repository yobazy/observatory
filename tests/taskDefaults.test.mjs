import test from 'node:test';
import assert from 'node:assert/strict';
import { lastUsed, openingKind, opensFresh, picked, rememberUsed } from '../src/nebula/taskDefaults.ts';
import { taskBranch } from '../src/nebula/branches.ts';
import { careRows, careWords, whereRows, whereWords, NEW_WORKTREE, FAN_OUT } from '../src/nebula/runLine.ts';

function store(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}
const KEY = 'observatory.taskDefaults';

const DEFAULTS = { kind: 'claude', fresh: false };

test("a project's next task opens on the agent and the kind of checkout picked for its last one", () => {
  const s = store();
  rememberUsed('shop', { kind: 'codex', fresh: true }, DEFAULTS, s, 1000);
  assert.deepEqual(lastUsed('shop', s), { kind: 'codex', kindOver: 'claude', fresh: true, freshOver: false, at: 1000 });
  assert.equal(lastUsed('blog', s), null);
  assert.equal(openingKind(lastUsed('shop', s), ['claude', 'codex'], 'claude'), 'codex');
  assert.equal(opensFresh(lastUsed('shop', s), false), true);
  assert.equal(opensFresh(lastUsed('shop', s), undefined), true);
});

test('a default changed in Settings since the pick takes over again', () => {
  const s = store();
  rememberUsed('shop', { kind: 'codex', fresh: false }, { kind: 'claude', fresh: true }, s, 1);
  const last = lastUsed('shop', s);
  assert.equal(opensFresh(last, true), false);
  assert.equal(opensFresh(last, false), false);
  assert.equal(opensFresh({ fresh: true, freshOver: true, at: 1 }, false), false);
  assert.equal(openingKind(last, ['claude', 'codex', 'cursor'], 'claude'), 'codex');
  assert.equal(openingKind(last, ['claude', 'codex', 'cursor'], 'cursor'), 'cursor');
});

test('only what was picked is noted, and the rest stays as it was', () => {
  const s = store();
  rememberUsed('shop', { kind: 'codex', fresh: true }, DEFAULTS, s, 1);
  rememberUsed('shop', { fresh: false }, { kind: 'cursor', fresh: true }, s, 2);
  assert.deepEqual(lastUsed('shop', s), { kind: 'codex', kindOver: 'claude', fresh: false, freshOver: true, at: 2 });
  rememberUsed('shop', {}, DEFAULTS, s, 3);
  assert.equal(lastUsed('shop', s).at, 2);
  assert.equal(s.data[KEY].includes('undefined'), false);
});

test('what a start leaves for the next task is what was picked in the box, nothing it came with', () => {
  const plain = { kind: 'codex', kindPicked: true, preset: false, fresh: true, wherePicked: true, fanning: false };
  assert.deepEqual(picked(plain), { kind: 'codex', fresh: true });
  // A duplicate's agent, a checkout it was opened from or a linked issue chose: not picked.
  assert.deepEqual(picked({ ...plain, kindPicked: false, wherePicked: false }), { kind: undefined, fresh: undefined });
  assert.deepEqual(picked({ ...plain, preset: true }), { kind: undefined, fresh: true });
  assert.deepEqual(picked({ ...plain, fanning: true }), { kind: 'codex', fresh: undefined });
  assert.deepEqual(picked({ ...plain, fresh: false }), { kind: 'codex', fresh: false });
});

test('an agent turned off since falls back to the default; nothing kept follows the setting', () => {
  assert.equal(openingKind({ kind: 'cursor', kindOver: 'claude', at: 1 }, ['claude', 'codex'], 'claude'), 'claude');
  assert.equal(openingKind(null, ['claude', 'codex'], 'codex'), 'codex');
  assert.equal(opensFresh(null, true), true);
  assert.equal(opensFresh(null, undefined), false);
  assert.equal(opensFresh({ kind: 'codex', kindOver: 'claude', at: 1 }, true), true);
});

test('a broken or hand-edited record reads as nothing kept, and the next write mends it', () => {
  for (const bad of ['{nope', '[]', '"x"', 'null']) {
    const s = store({ [KEY]: bad });
    assert.equal(lastUsed('shop', s), null);
    rememberUsed('shop', { kind: 'codex' }, DEFAULTS, s, 5);
    assert.deepEqual(JSON.parse(s.data[KEY]), { shop: { kind: 'codex', kindOver: 'claude', at: 5 } });
  }
  const odd = store({ [KEY]: JSON.stringify({ shop: { kind: 7, fresh: 'yes', at: 'x' }, blog: 'main' }) });
  assert.deepEqual(lastUsed('shop', odd), { kind: undefined, kindOver: undefined, fresh: undefined, freshOver: undefined, at: 0 });
  assert.equal(lastUsed('blog', odd), null);
  rememberUsed('blog', { fresh: true }, DEFAULTS, odd, 9);
  assert.deepEqual(lastUsed('blog', odd), { kind: undefined, kindOver: undefined, fresh: true, freshOver: false, at: 9 });
});

test('only the 200 projects used most recently are kept, and a full store loses nothing but the note', () => {
  const s = store();
  for (let i = 0; i < 205; i++) rememberUsed(`p${i}`, { kind: 'codex' }, DEFAULTS, s, i);
  const kept = Object.keys(JSON.parse(s.data[KEY]));
  assert.equal(kept.length, 200);
  assert.equal(lastUsed('p4', s), null);
  assert.equal(lastUsed('p5', s).at, 5);
  const full = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  assert.doesNotThrow(() => rememberUsed('shop', { kind: 'codex' }, DEFAULTS, full, 1));
  rememberUsed('', { kind: 'codex' }, DEFAULTS, s, 999);
  assert.equal(Object.keys(JSON.parse(s.data[KEY])).length, 200);
});

test("a task's branch is its first telling words, without the filler", () => {
  assert.equal(taskBranch('Fix the login redirect loop when the session cookie has expired'), 'fix-login-redirect-loop');
  assert.equal(taskBranch('Add dark mode to the settings page'), 'add-dark-mode-settings');
  assert.equal(taskBranch('Please can you rename `getUser()` → fetchUser, everywhere!'), 'rename-getuser-fetchuser-everywhere');
  assert.equal(taskBranch('re-index nightly\nand then report'), 're-index-nightly-report');
});

test("a link, a dropped file's path and accents don't end up in the name", () => {
  assert.equal(taskBranch("'/home/dev/Pictures/shot 1.png' look at this crash"), 'look-crash');
  assert.equal(taskBranch('/home/dev/shots/crash.png look at this crash'), 'look-crash');
  assert.equal(taskBranch('Fix https://github.com/acme/shop/issues/12 before the demo'), 'fix-before-demo');
  assert.equal(taskBranch('C:\\Users\\dev\\notes.txt summarise'), 'summarise');
  assert.equal(taskBranch('Añadir página de búsqueda'), 'anadir-pagina-de-busqueda');
  assert.equal(taskBranch('~/notes/todo.md', [], new Date(2026, 0, 2, 3, 4)), 'task-0102-0304');
  assert.equal(taskBranch('tidy src/components/Menu.tsx and docs/testing.md'), 'tidy');
  // Words with a slash or an apostrophe in them are still words.
  assert.equal(taskBranch('Fix the CI/CD pipeline'), 'fix-ci-cd-pipeline');
  assert.equal(taskBranch("don't use src/app/main.ts, it's broken"), 'dont-use-broken');
  // Only the opening words are read, so a pasted log costs nothing.
  assert.equal(taskBranch(`Fix login ${'x'.repeat(100000)}`), 'fix-login');
});

test('a task of only filler keeps its words; a long word is cut, and a name stops before it runs long', () => {
  assert.equal(taskBranch('do it'), 'do');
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

test('the run line calls the main checkout that, with its branch only when it is an unusual one', () => {
  assert.equal(whereWords('w2', trees), 'cart-sync');
  assert.equal(whereWords('w1', trees), 'the main checkout');
  assert.equal(whereWords('w1', [{ id: 'w1', branch: 'release-2', is_main: true }]), 'the main checkout (release-2)');
  assert.equal(whereWords('gone', trees), 'a new worktree');
});

test('the care a thread will get is its own, else the one it inherits, and the unset row says whose that is', () => {
  assert.equal(careWords(null, { level: 'careful' }), 'Careful');
  assert.equal(careWords('quick', { level: 'careful' }), 'Quick');
  const rows = careRows({ level: 'standard', from: 'project' });
  assert.deepEqual(rows.map((c) => c.label), ['Quick', "Standard (the project's default)", 'Careful']);
  assert.equal(rows[1].note, 'Checked before done when Check before done is on.');
  assert.equal(careRows({ level: 'careful', from: 'global' })[1].label, "Careful (Settings' default)");
});
