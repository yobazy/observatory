import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultMode, newSuggestions, sharedFilesOf, sharedNotice, withMode, withShared, withoutShared } from '../src/nebula/sharedFileList.ts';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
const cards = await import('../src/nebula/cards.ts');

test("a project's shared files are kept with its card across a reload, and changing them keeps the rest", () => {
  localStorage.clear();
  cards.reloadCards();
  const draft = cards.draftCard({ files: [], isGitRepo: true });
  cards.patchCard('p1', { pushAfterTurn: true, permissions: 'free' }, draft);
  cards.patchCard('p1', { sharedFiles: [{ path: '.env', mode: 'copy' }, { path: 'node_modules', mode: 'link' }] }, draft);
  cards.reloadCards();
  assert.deepEqual(cards.cardFor('p1').sharedFiles, [
    { path: '.env', mode: 'copy' },
    { path: 'node_modules', mode: 'link' },
  ]);
  assert.equal(cards.cardFor('p1').pushAfterTurn, true);
  assert.equal(cards.cardFor('p1').permissions, 'free');
  // The last one removed clears the field.
  cards.patchCard('p1', { sharedFiles: undefined }, draft);
  cards.reloadCards();
  assert.equal('sharedFiles' in cards.cardFor('p1'), false);
  assert.equal(cards.cardFor('p1').permissions, 'free');
});

test("a project's worktree scripts are kept with its card across a reload", () => {
  localStorage.setItem(
    'observatory.cards',
    JSON.stringify({ cards: { p: { description: 'x', setupCommand: 'npm ci', archiveCommand: 'make clean', useOrcaYaml: true }, q: { description: 'y', setupCommand: 7, useOrcaYaml: 'yes' } } }),
  );
  cards.reloadCards();
  assert.equal(cards.cardFor('p').setupCommand, 'npm ci');
  assert.equal(cards.cardFor('p').archiveCommand, 'make clean');
  assert.equal(cards.cardFor('p').useOrcaYaml, true);
  // Anything else stored there is left out.
  assert.equal('setupCommand' in cards.cardFor('q'), false);
  assert.equal('useOrcaYaml' in cards.cardFor('q'), false);
});

test('a stored list is read without the entries a hand edit could break', () => {
  localStorage.setItem(
    'observatory.cards',
    JSON.stringify({ cards: { p: { description: 'x', sharedFiles: [{ path: '.env', mode: 'copy' }, { path: 'x', mode: 'move' }, { path: '  ', mode: 'link' }, 'node_modules', null, { mode: 'link' }] } } }),
  );
  cards.reloadCards();
  assert.deepEqual(cards.cardFor('p').sharedFiles, [{ path: '.env', mode: 'copy' }]);
  assert.deepEqual(sharedFilesOf({ sharedFiles: 'nope' }), []);
  assert.deepEqual(sharedFilesOf(null), []);
});

test('a package folder is linked by default and anything else copied', () => {
  assert.equal(defaultMode('node_modules'), 'link');
  assert.equal(defaultMode('web/node_modules'), 'link');
  assert.equal(defaultMode('.env'), 'copy');
  assert.equal(defaultMode('node_modules_old'), 'copy');
});

test('adding, switching and removing a path change only that one, and a path is listed once', () => {
  let list = withShared([], '.env');
  list = withShared(list, 'node_modules');
  list = withShared(list, '.env', 'link');
  assert.deepEqual(list, [
    { path: '.env', mode: 'copy' },
    { path: 'node_modules', mode: 'link' },
  ]);
  list = withMode(list, '.env', 'link');
  assert.deepEqual(list, [
    { path: '.env', mode: 'link' },
    { path: 'node_modules', mode: 'link' },
  ]);
  assert.deepEqual(withoutShared(list, '.env'), [{ path: 'node_modules', mode: 'link' }]);
});

test("Suggest leaves out what's on the list already", () => {
  const suggested = [
    { path: '.env', mode: 'copy' },
    { path: '.env.local', mode: 'copy' },
    { path: 'node_modules', mode: 'link' },
  ];
  assert.deepEqual(newSuggestions(suggested, [{ path: '.env', mode: 'link' }]), [
    { path: '.env.local', mode: 'copy' },
    { path: 'node_modules', mode: 'link' },
  ]);
});

test('a notice names only what was refused or failed', () => {
  assert.equal(sharedNotice('fix-login', { lines: ['copied .env', 'skipped .env.local: not in the main checkout'], problems: 0 }), null);
  assert.equal(
    sharedNotice('fix-login', { lines: ['copied .env', 'refused ../x: it leaves the repo', "couldn't link y: denied", 'kept z: the worktree already has it'], problems: 2 }),
    "Shared files in fix-login: refused ../x: it leaves the repo; couldn't link y: denied",
  );
});
