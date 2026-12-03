import test from 'node:test';
import assert from 'node:assert/strict';
import {
  byFile,
  filteredRows,
  folderMarks,
  hitSegments,
  opened,
  rangeSegments,
  splitPath,
  treeRows,
  windowOf,
} from '../src/nebula/fileText.ts';

test('quick open bolds the letters that matched', () => {
  assert.deepEqual(hitSegments('src/App.tsx', [4, 5, 6]), [
    { text: 'src/', hit: false },
    { text: 'App', hit: true },
    { text: '.tsx', hit: false },
  ]);
});

test('search bolds each match in the line', () => {
  assert.deepEqual(rangeSegments('const total = cart.total;', [[6, 11], [19, 24]]), [
    { text: 'const ', hit: false },
    { text: 'total', hit: true },
    { text: ' = cart.', hit: false },
    { text: 'total', hit: true },
    { text: ';', hit: false },
  ]);
  assert.deepEqual(rangeSegments('abc', []), [{ text: 'abc', hit: false }]);
});

test('hits group by file in the order the files came', () => {
  const h = (path, line) => ({ path, line, text: '', ranges: [] });
  const groups = byFile([h('b.ts', 1), h('a.ts', 4), h('b.ts', 9)]);
  assert.deepEqual(groups.map((g) => [g.path, g.hits.map((x) => x.line)]), [['b.ts', [1, 9]], ['a.ts', [4]]]);
});

test('a file opened again moves to the front, once', () => {
  assert.deepEqual(opened(['a', 'b', 'c'], 'c'), ['c', 'a', 'b']);
  assert.equal(opened(Array.from({ length: 40 }, (_, i) => `f${i}`), 'new').length, 30);
  assert.deepEqual(splitPath('src/components/Button.tsx'), { name: 'Button.tsx', dir: 'src/components' });
  assert.deepEqual(splitPath('README.md'), { name: 'README.md', dir: '' });
});

test('a folder takes the strongest mark of what changed inside it', () => {
  const marks = folderMarks({ 'src/a.ts': 'modified', 'src/ui/b.ts': 'untracked', 'src/ui/c.ts': 'added', 'docs/x.md': 'deleted' });
  assert.equal(marks.src, 'added');
  assert.equal(marks['src/ui'], 'added');
  assert.equal(marks.docs, 'deleted');
  assert.equal(marks['src/a.ts'], undefined, 'files keep their own');
});

const d = (path, dir = false) => ({ name: path.split('/').pop(), path, dir, ignored: false });

test('the tree shows open folders’ children under them', () => {
  const children = {
    '': [d('src', true), d('README.md')],
    src: [d('src/ui', true), d('src/main.ts')],
    'src/ui': [d('src/ui/Button.tsx')],
  };
  const rows = treeRows(children, new Set(['src']));
  assert.deepEqual(rows.map((r) => `${r.depth}:${r.entry.name}`), ['0:src', '1:ui', '1:main.ts', '0:README.md']);
  assert.ok(rows[0].open);
  assert.ok(!rows[1].open);
});

test('filtering the tree finds files anywhere, with their folders open', () => {
  const rows = filteredRows(['src/ui/Button.tsx', 'src/main.ts', 'docs/buttons.md', 'README.md'], 'button');
  assert.deepEqual(rows.map((r) => `${r.depth}:${r.entry.name}`), ['0:docs', '1:buttons.md', '0:src', '1:ui', '2:Button.tsx']);
});

test('a long list draws only the rows in view', () => {
  assert.deepEqual(windowOf(1000, 24, 2400, 480, 5), { first: 95, last: 125 });
  assert.deepEqual(windowOf(10, 24, 0, 480, 5), { first: 0, last: 10 });
});
