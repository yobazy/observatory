import test from 'node:test';
import assert from 'node:assert/strict';
import { batched, fileHref, fileTarget, keptFileHref } from '../src/nebula/fileLinks.ts';

test('a path in a code span keeps the line and column it points at', () => {
  assert.deepEqual(fileTarget('src/a.ts'), { path: 'src/a.ts' });
  assert.deepEqual(fileTarget('src/a.ts:12'), { path: 'src/a.ts', line: 12 });
  assert.deepEqual(fileTarget('src/a.ts:12:5'), { path: 'src/a.ts', line: 12, col: 5 });
  assert.deepEqual(fileTarget('src/a.ts#L10C5'), { path: 'src/a.ts', line: 10, col: 5 });
  assert.deepEqual(fileTarget('src/a.ts#L10-L20'), { path: 'src/a.ts', line: 10 });
  assert.deepEqual(fileTarget('/Users/me/r/a.ts:3'), { path: '/Users/me/r/a.ts', line: 3 });
  assert.deepEqual(fileTarget('file:///tmp/a%20b.md#L2'), { path: '/tmp/a b.md', line: 2 });
});

test('prose, urls and bare names are not file targets', () => {
  assert.equal(fileTarget('npm test'), null);
  assert.equal(fileTarget('v1.2'), null);
  assert.equal(fileTarget('a.ts'), null, 'a bare name needs a folder or a previewable kind');
  assert.equal(fileTarget('https://x.dev/a.ts'), null);
  assert.equal(fileTarget('src/a.ts#intro'), null, 'an anchor is not a line');
  assert.deepEqual(fileTarget('src/a.ts:0'), { path: 'src/a.ts' }, 'line 0 is no line');
});

test('a markdown link to a file is read from its address', () => {
  assert.deepEqual(fileHref('src/a.ts#L12'), { path: 'src/a.ts', line: 12 });
  assert.deepEqual(fileHref('Reader.tsx:40:2'), { path: 'Reader.tsx', line: 40, col: 2 });
  assert.deepEqual(fileHref('./docs/My%20Notes.md'), { path: './docs/My Notes.md' });
  assert.deepEqual(fileHref('file:///abs/a.ts#L3C1'), { path: '/abs/a.ts', line: 3, col: 1 });
  assert.equal(fileHref('https://github.com/a/b'), null);
  assert.equal(fileHref('mailto:a@b.c'), null);
  assert.equal(fileHref('#heading'), null);
  assert.equal(fileHref('README'), null, 'no folder, no extension');
  assert.equal(fileHref('mailto:123@b.c'), null, 'a digit after a scheme is no line');
  assert.equal(fileHref('localhost:3000'), null);
});

test('a file link keeps an address the sanitizer lets through', () => {
  assert.equal(keptFileHref('file:///abs/my%20notes/a.ts#L3C1'), '/abs/my%20notes/a.ts#L3C1');
  assert.deepEqual(fileHref(keptFileHref('file:///abs/my%20notes/a.ts#L3C1')), { path: '/abs/my notes/a.ts', line: 3, col: 1 });
  assert.equal(keptFileHref('file:///abs/a.ts'), '/abs/a.ts');
  assert.equal(keptFileHref('Reader.tsx:40:2'), './Reader.tsx:40:2');
  assert.deepEqual(fileHref(keptFileHref('Reader.tsx:40:2')), { path: './Reader.tsx', line: 40, col: 2 });
  for (const same of ['src/a.ts:12', './a.ts:3', 'a.ts#L12', 'https://x.dev:8080/a', 'mailto:123@b.c', 'localhost:3000', '#top']) {
    assert.equal(keptFileHref(same), same);
  }
});

test('asks in the same tick go to the app once, each getting its own answers', async () => {
  const asked = [];
  let run = null;
  const ask = batched(
    async (keys) => {
      asked.push(keys);
      return keys.map((k) => k.toUpperCase());
    },
    (f) => (run = f),
  );
  const a = ask(['a', 'b']);
  const b = ask(['b', 'c']);
  run();
  assert.deepEqual(await a, ['A', 'B']);
  assert.deepEqual(await b, ['B', 'C']);
  assert.deepEqual(asked, [['a', 'b', 'c']], 'one call, each key once');
  const c = ask(['d']);
  run();
  assert.deepEqual(await c, ['D']);
  assert.equal(asked.length, 2, 'the next tick asks again');
});

test('sandbox file destinations survive sanitization as absolute paths without accepting authorities', () => {
  const href = 'sandbox:/mnt/data/a%20b.png';
  assert.equal(keptFileHref(href), '/mnt/data/a%20b.png');
  assert.deepEqual(fileHref(href), { path: '/mnt/data/a b.png' });
  assert.deepEqual(fileTarget(href), fileHref(keptFileHref(href)));
  for (const bad of ['sandbox://host/a.png', 'sandbox:relative.png', 'sandbox:/%ZZ.png']) {
    assert.equal(fileHref(bad), null);
  }
});
