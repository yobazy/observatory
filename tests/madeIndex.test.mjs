import test from 'node:test';
import assert from 'node:assert/strict';
import { addFrom, addPaths, filesIn, latestFor, readIndex } from '../src/nebula/madeIndex.ts';

const reply = (text, at) => ({ kind: 'claude', text, at });
const rows = (index) => index.map((i) => `${i.path} ${i.kind} ${i.thread} ${i.at}`);

test('entries linking /x/a.png twice and /x/b.pdf give two items, newest first', () => {
  const entries = [
    reply('Here it is: `/x/a.png`', 100),
    reply('The report is at /x/b.pdf.', 200),
    reply('Again, with the fix: /x/a.png', 300),
  ];
  assert.deepEqual(rows(addFrom([], 't1', entries)), ['/x/a.png picture t1 300000', '/x/b.pdf pdf t1 200000']);
});

test('a reply names pictures, PDFs, mockups and docs by absolute path, code span or link, in order', () => {
  const text = [
    'The mockup is at `mockups/checkout.html`, the plan in [the plan](docs/plan.md#L3).',
    'Shots: /r/shots/before.png and "/r/shots/after.jpg", notes in `/tmp/notes.md:12`.',
    'Not these: https://example.com/a.png, src/a.ts, `~/x.md`, /r/a.md.bak, README.md',
  ].join('\n');
  assert.deepEqual(filesIn(text, '/r'), [
    '/r/mockups/checkout.html',
    '/r/docs/plan.md',
    '/r/shots/before.png',
    '/r/shots/after.jpg',
    '/tmp/notes.md',
  ]);
});

test('a relative path with no thread folder to resolve against is left out', () => {
  assert.deepEqual(filesIn('See `docs/plan.md` and /abs/x.pdf'), ['/abs/x.pdf']);
});

test('your own messages are not read for files', () => {
  const entries = [{ kind: 'you', text: 'Look at /x/mine.png', at: 5 }, reply('Made /x/theirs.png', 6)];
  assert.deepEqual(rows(addFrom([], 't1', entries)), ['/x/theirs.png picture t1 6000']);
});

test('a newer mention by another thread moves the file up and gives it that thread', () => {
  const index = addPaths([], 't1', ['/x/a.png', '/x/b.html'], 1000);
  const after = addPaths(index, 't2', ['/x/b.html'], 2000);
  assert.deepEqual(rows(after), ['/x/b.html mockup t2 2000', '/x/a.png picture t1 1000']);
});

test('reading the same replies again leaves the index as it was', () => {
  const entries = [reply('/x/a.png', 10)];
  const index = addFrom([], 't1', entries);
  assert.equal(addFrom(index, 't1', entries), index);
  // An older mention doesn't move it back either.
  assert.equal(addPaths(index, 't2', ['/x/a.png'], 5000), index);
});

test('the index keeps the newest up to its cap', () => {
  let index = [];
  for (let i = 1; i <= 6; i++) index = addPaths(index, 't1', [`/x/${i}.png`], i, 4);
  assert.deepEqual(index.map((i) => i.path), ['/x/6.png', '/x/5.png', '/x/4.png', '/x/3.png']);
});

test("a thread's latest pictures, newest first, without other threads' or other kinds", () => {
  let index = addPaths([], 't1', ['/x/1.png'], 1);
  index = addPaths(index, 't2', ['/x/2.png'], 2);
  index = addPaths(index, 't1', ['/x/3.pdf'], 3);
  index = addPaths(index, 't1', ['/x/4.webp', '/x/5.svg'], 4);
  assert.deepEqual(latestFor(index, 't1', 2).map((i) => i.path), ['/x/4.webp', '/x/5.svg']);
  assert.deepEqual(latestFor(index, 't1', 9, ['pdf']).map((i) => i.path), ['/x/3.pdf']);
});

test('a stored index reads back without what is malformed, kinds worked out again', () => {
  const raw = [
    { path: '/x/a.md', thread: 't1', at: 5 },
    { path: 'rel/b.png', thread: 't1', at: 9 },
    { path: '/x/c.ts', thread: 't1', at: 9 },
    { path: '/x/d.png', thread: 't1', at: 'soon' },
    null,
    { path: '/x/e.pdf', thread: 't2', at: 7 },
  ];
  assert.deepEqual(rows(readIndex(raw)), ['/x/e.pdf pdf t2 7', '/x/a.md doc t1 5']);
  assert.deepEqual(readIndex({ not: 'a list' }), []);
});
