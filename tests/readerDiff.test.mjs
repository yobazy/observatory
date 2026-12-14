import test from 'node:test';
import assert from 'node:assert/strict';
import { changedFiles, gutterChars, parseStepDiff, patchText } from '../src/nebula/readerDiff.ts';

test('a logged patch reads with the lines it landed on', () => {
  const d = parseStepDiff('@@ -11,3 +11,4 @@\n  a\n- b\n+ B\n+ C\n  d\n@@ -40,1 +41,1 @@\n- x\n+ X');
  assert.deepEqual(
    d.rows.map((r) => [r.kind, r.text, r.line]),
    [
      ['same', 'a', 11],
      ['del', 'b', 12],
      ['add', 'B', 12],
      ['add', 'C', 13],
      ['same', 'd', 14],
      ['gap', '', null],
      ['del', 'x', 40],
      ['add', 'X', 41],
    ],
  );
  assert.equal(d.added, 3);
  assert.equal(d.removed, 2);
  assert.equal(d.numbered, true);
  assert.equal(d.truncated, false);
  assert.equal(gutterChars(d), 3);
});

test('a change read from the call alone has no line numbers', () => {
  const d = parseStepDiff('- old\n+ new\n…\n- a\n+ b');
  assert.equal(d.numbered, false);
  assert.equal(gutterChars(d), 0, 'none rather than made up');
  assert.deepEqual(d.rows.map((r) => r.line), [null, null, null, null, null]);
  assert.equal(d.rows[2].kind, 'gap', 'between the edits of a MultiEdit');
});

test('a clipped diff says so and counts what it shows', () => {
  const d = parseStepDiff('+ a\n+ b\n… 12 more lines');
  assert.equal(d.truncated, true);
  assert.equal(d.added, 2);
  assert.equal(d.rows.length, 2);
});

test('the gutter widens for long files', () => {
  assert.equal(gutterChars(parseStepDiff('@@ -1200,1 +1200,1 @@\n- a\n+ b')), 5);
});

test('an empty line keeps its sign', () => {
  const d = parseStepDiff('@@ -0,0 +1,3 @@\n+ a\n+ \n+ b');
  assert.deepEqual(d.rows.map((r) => [r.text, r.line]), [['a', 1], ['', 2], ['b', 3]]);
});

test('copy diff gives a patch to paste', () => {
  assert.equal(patchText(parseStepDiff('@@ -1,2 +1,2 @@\n  a\n- b\n+ B')), ' a\n-b\n+B');
});

test('a turn rolls its changes up per file', () => {
  const step = (tool, target, detail, ok = true) => ({ tool, target, ok, detail });
  const entries = [
    { n: 0, kind: 'steps', text: '', at: 0, steps: [step('Edit', '/r/a.ts', '- x\n+ y'), step('Read', '/r/b.ts'), step('Write', '/r/c.ts', '+ 1\n+ 2\n… 3 more lines')] },
    { n: 1, kind: 'steps', text: '', at: 0, steps: [step('Edit', '/r/a.ts', '@@ -4,1 +4,2 @@\n- z\n+ z\n+ w'), step('Edit', '/r/d.ts', '- q', false)] },
  ];
  const files = changedFiles(entries);
  assert.deepEqual(files.map((f) => [f.path, f.added, f.removed, f.truncated, f.steps.length]), [
    ['/r/a.ts', 3, 2, false, 2],
    ['/r/c.ts', 2, 0, true, 1],
  ]);
});

test('a file whose change the log shows no lines of is not listed as +0 −0', () => {
  const step = (tool, target, detail) => ({ tool, target, ok: true, ...(detail === undefined ? {} : { detail }) });
  const entries = [
    { n: 0, kind: 'steps', text: '', at: 0, steps: [step('Edit', '/r/a.ts', '- x\n+ y'), step('NotebookEdit', '/r/n.ipynb'), step('Write', '/r/empty.ts')] },
  ];
  assert.deepEqual(changedFiles(entries).map((f) => [f.path, f.added, f.removed]), [['/r/a.ts', 1, 1]]);
});

test('a diff is read once per text and the same rows come back', () => {
  const text = '@@ -1,1 +1,1 @@\n- once\n+ twice';
  assert.equal(parseStepDiff(text), parseStepDiff(['@@ -1,1 +1,1 @@', '- once', '+ twice'].join('\n')));
});
