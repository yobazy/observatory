import test from 'node:test';
import assert from 'node:assert/strict';
import { SLASH_COMMANDS, choose, filterFiles, filterPicks, fuzzyScore, tokenAt } from '../src/nebula/pickers.ts';

test('a slash at the start of the box opens commands', () => {
  assert.deepEqual(tokenAt('/', 1), { kind: 'slash', query: '', from: 0, to: 1 });
  assert.deepEqual(tokenAt('/comp', 5), { kind: 'slash', query: 'comp', from: 0, to: 5 });
  assert.deepEqual(tokenAt('/comp', 3), { kind: 'slash', query: 'co', from: 0, to: 5 }, 'the caret mid-word');
  assert.equal(tokenAt('/compact now', 12), null, 'past the command');
  assert.equal(tokenAt('see /compact', 12), null, 'only at the very start');
  assert.equal(tokenAt('a/b', 3), null);
});

test('an at sign opens files', () => {
  assert.deepEqual(tokenAt('look at @src/ca', 15), { kind: 'file', query: 'src/ca', from: 8, to: 15 });
  assert.deepEqual(tokenAt('@', 1), { kind: 'file', query: '', from: 0, to: 1 });
  assert.equal(tokenAt('me@example', 10), null, 'not inside a word');
  assert.equal(tokenAt('@a.ts done', 10), null, 'past the path');
});

test('commands filter by name first, then description', () => {
  const picks = [...SLASH_COMMANDS, { name: 'ship', description: 'Commit and push', skill: true }];
  assert.deepEqual(filterPicks(picks, 'c').map((p) => p.name), ['clear', 'compact', 'context', 'mcp'], 'not every description with a c in it');
  assert.deepEqual(filterPicks(picks, 'push').map((p) => p.name), ['ship']);
  assert.deepEqual(filterPicks(picks, 'mod').map((p) => p.name), ['model']);
  assert.deepEqual(filterPicks(picks, 'MCP').map((p) => p.name), ['mcp']);
  assert.equal(filterPicks(picks, '').length, picks.length);
  assert.deepEqual(filterPicks(picks, 'zzz'), []);
});

test('files filter fuzzily, the name of the file first', () => {
  const files = ['src/catalog/slug.ts', 'src/catalog/slug.test.ts', 'docs/slugging-notes.md', 'src/routes/sitemap.ts', 'package.json'];
  assert.deepEqual(filterFiles(files, 'slug').slice(0, 3), ['src/catalog/slug.ts', 'src/catalog/slug.test.ts', 'docs/slugging-notes.md']);
  assert.equal(filterFiles(files, 'stest')[0], 'src/catalog/slug.test.ts', 'letters spread out');
  assert.deepEqual(filterFiles(files, 'smap'), ['src/routes/sitemap.ts']);
  assert.equal(filterFiles(files, 'catalog/s')[0], 'src/catalog/slug.ts', 'a folder and the start of a name');
  assert.equal(filterFiles(files, 'rsite')[0], 'src/routes/sitemap.ts', 'across folders');
  assert.deepEqual(filterFiles(files, 'qqq'), []);
  assert.equal(fuzzyScore('a/b.ts', 'x'), -1);
  assert.deepEqual(filterFiles(files, '', 2), ['package.json', 'docs/slugging-notes.md'], 'nearest the top first');
  assert.equal(filterFiles(files, 's', 3).length, 3, 'at most the limit');
});

test('choosing puts the command or path in the box', () => {
  assert.deepEqual(choose('/comp', tokenAt('/comp', 5), 'compact'), { text: '/compact ', caret: 9 });
  const t = 'look at @sl please';
  assert.deepEqual(choose(t, tokenAt(t, 11), 'src/catalog/slug.ts'), { text: 'look at @src/catalog/slug.ts please', caret: 29 });
});
