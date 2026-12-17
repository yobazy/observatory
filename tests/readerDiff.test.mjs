import test from 'node:test';
import assert from 'node:assert/strict';
import { diffPatch, gutterChars, parseStepDiff, patchText } from '../src/nebula/readerDiff.ts';
import { changedFiles, fileKey, fileOps, fileType } from '../src/nebula/readerFiles.ts';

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
  assert.equal(d.kind, 'edited');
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

test('a new, a deleted and a moved file say so ahead of their lines', () => {
  const added = parseStepDiff('new file\n@@ -0,0 +1,2 @@\n+ x\n+ y');
  assert.deepEqual([added.kind, added.from, added.added, added.rows.length], ['added', null, 2, 2]);
  const gone = parseStepDiff('deleted file\n@@ -1,1 +0,0 @@\n- z');
  assert.deepEqual([gone.kind, gone.removed, gone.rows[0].old], ['deleted', 1, 1]);
  const moved = parseStepDiff('rename from /r/old.ts\n@@ -4,1 +4,1 @@\n- a\n+ b');
  assert.deepEqual([moved.kind, moved.from, moved.rows.length], ['renamed', '/r/old.ts', 2]);
  assert.equal(parseStepDiff('- new file').kind, 'edited', 'a removed line that reads "new file" is code');
});

test('a logged patch keeps its hunks where they landed, so its numbers show', () => {
  const p = diffPatch(parseStepDiff('@@ -11,3 +11,4 @@\n  a\n- b\n+ B\n+ C\n  d\n@@ -40,1 +41,1 @@\n- x\n+ X'));
  assert.equal(p.numbered, true);
  assert.equal(p.text, '--- a\n+++ b\n@@ -11,3 +11,4 @@\n a\n-b\n+B\n+C\n d\n@@ -40,1 +41,1 @@\n-x\n+X\n');
});

test('a change without positions gets made-up hunks and hides their numbers', () => {
  const p = diffPatch(parseStepDiff('- old\n+ new\n…\n- a\n+ b'));
  assert.equal(p.numbered, false);
  assert.equal(p.text, '--- a\n+++ b\n@@ -1,1 +1,1 @@\n-old\n+new\n@@ -3,1 +3,1 @@\n-a\n+b\n', 'a line apart, so the break still draws');
});

test('hunks that run backwards hide their numbers rather than show wrong ones', () => {
  const p = diffPatch(parseStepDiff('@@ -40,1 +40,1 @@\n- x\n+ X\n@@ -3,1 +3,1 @@\n- a\n+ b'));
  assert.equal(p.numbered, false);
  assert.match(p.text, /^--- a\n\+\+\+ b\n@@ -1,1 \+1,1 @@/);
});

test('a new file is all added from line 1 and a deleted one all removed', () => {
  assert.equal(diffPatch(parseStepDiff('new file\n@@ -0,0 +1,2 @@\n+ x\n+ y')).text, '--- a\n+++ b\n@@ -0,0 +1,2 @@\n+x\n+y\n');
  const gone = diffPatch(parseStepDiff('deleted file\n@@ -1,2 +0,0 @@\n- x\n- y'));
  assert.deepEqual([gone.numbered, gone.text], [true, '--- a\n+++ b\n@@ -1,2 +0,0 @@\n-x\n-y\n']);
  assert.equal(diffPatch(parseStepDiff('rename from /r/a.ts')), null, 'a move alone has no rows to draw');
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

test('a relative and an absolute spelling of one file are one row', () => {
  const step = (target, detail) => ({ tool: 'Edit', target, ok: true, detail });
  const entries = [{ n: 0, kind: 'steps', text: '', at: 0, steps: [step('src/a.ts', '- x\n+ y'), step('/r/src/a.ts', '- p\n+ q'), step('./src/../src/a.ts', '+ z')] }];
  const files = changedFiles(entries, '/r');
  assert.deepEqual(files.map((f) => [f.path, f.added, f.removed, f.steps.length]), [['/r/src/a.ts', 3, 2, 3]]);
  assert.equal(fileKey('a//b/./c.ts', '/r/'), '/r/a/b/c.ts');
  assert.equal(fileKey('../up.ts', '/r/w'), '/r/up.ts');
});

test("a subagent's edits count in its parent's turn, where its call is", () => {
  const entries = [
    { n: 0, kind: 'steps', text: '', at: 0, steps: [{ tool: 'Edit', target: '/r/a.ts', ok: true, detail: '- x\n+ y' }, { tool: 'Agent', target: 'Fix b', ok: true, id: 'toolu_1' }] },
  ];
  const subs = new Map([['toolu_1', [{ n: 0, kind: 'steps', text: '', at: 0, steps: [{ tool: 'Write', target: 'b.ts', ok: true, detail: 'new file\n@@ -0,0 +1,1 @@\n+ b' }, { tool: 'Edit', target: '/r/a.ts', ok: true, detail: '+ more' }] }]]]);
  assert.deepEqual(changedFiles(entries, '/r', subs).map((f) => [f.path, f.kind, f.added, f.removed]), [
    ['/r/a.ts', 'edited', 2, 1],
    ['/r/b.ts', 'added', 1, 0],
  ]);
});

test("a fork's copy of its parent's steps counts once, and its own call doesn't loop", () => {
  const edit = { tool: 'Edit', target: '/r/a.ts', ok: true, detail: '- x\n+ y', id: 'toolu_e' };
  const call = { tool: 'Agent', target: 'Fork', ok: true, id: 'toolu_1' };
  const entries = [{ n: 0, kind: 'steps', text: '', at: 0, steps: [edit, call] }];
  // The fork's log: the parent's steps, its own call among them, then its own.
  const own = { tool: 'Edit', target: '/r/b.ts', ok: true, detail: '+ b', id: 'toolu_f' };
  const subs = new Map([['toolu_1', [{ n: 0, kind: 'steps', text: '', at: 0, steps: [{ ...edit }, { ...call }, own] }]]]);
  assert.deepEqual(changedFiles(entries, '/r', subs).map((f) => [f.path, f.added, f.removed]), [
    ['/r/a.ts', 1, 1],
    ['/r/b.ts', 1, 0],
  ]);
});

test('new, deleted and moved files keep what happened to them through later edits', () => {
  const step = (target, detail) => ({ tool: 'Edit', target, ok: true, detail });
  const entries = [{ n: 0, kind: 'steps', text: '', at: 0, steps: [
    step('/r/n.ts', 'new file\n@@ -0,0 +1,1 @@\n+ a'),
    step('/r/n.ts', '@@ -1,1 +1,1 @@\n- a\n+ b'),
    step('/r/a.ts', '- x\n+ y'),
    step('/r/b.ts', 'rename from /r/a.ts\n@@ -1,1 +1,1 @@\n- y\n+ z'),
    step('/r/gone.ts', 'deleted file\n@@ -1,1 +0,0 @@\n- q'),
  ] }];
  assert.deepEqual(changedFiles(entries, '/r').map((f) => [f.path, f.kind, f.from, f.added, f.removed, f.steps.length]), [
    ['/r/n.ts', 'added', null, 2, 1, 2],
    ['/r/b.ts', 'renamed', '/r/a.ts', 2, 2, 2],
    ['/r/gone.ts', 'deleted', null, 0, 1, 1],
  ]);
});

test('a plain rm or mv in a command removes or moves its files in the rollup', () => {
  const bash = (command, ok = true) => ({ tool: 'Bash', target: command, ok });
  const entries = [{ n: 0, kind: 'steps', text: '', at: 0, steps: [
    { tool: 'Edit', target: '/r/a.ts', ok: true, detail: '- x\n+ y' },
    bash('git mv a.ts lib/a.ts'),
    bash('rm old.md'),
    bash('rm never.md', false),
  ] }];
  assert.deepEqual(changedFiles(entries, '/r').map((f) => [f.path, f.kind, f.from, f.added]), [
    ['/r/lib/a.ts', 'renamed', '/r/a.ts', 1],
    ['/r/old.md', 'deleted', null, 0],
  ]);
});

test('only commands that plainly name their files are read', () => {
  assert.deepEqual(fileOps('rm -f a.ts "b.ts"'), [{ kind: 'deleted', path: 'a.ts' }, { kind: 'deleted', path: 'b.ts' }]);
  assert.deepEqual(fileOps('mv src/a.ts lib/'), [{ kind: 'renamed', from: 'src/a.ts', path: 'lib/a.ts' }]);
  assert.deepEqual(fileOps('mv src/a.ts lib'), [{ kind: 'renamed', from: 'src/a.ts', path: 'lib/a.ts' }], 'a name with no extension is a folder');
  assert.deepEqual(fileOps('git mv -f a.ts b.ts'), [{ kind: 'renamed', from: 'a.ts', path: 'b.ts' }]);
  for (const cmd of ['rm -rf dist', 'rm -r a', 'git rm --cached a.ts', 'git rm -n a.ts', 'mv -t lib a.ts', 'rm *.log', 'rm $F', 'cd x && rm a.ts', 'rm "a b.ts"', 'mv a b c/', 'rm ~/a.ts', 'rm a.ts src/long-na…', 'npm test'])
    assert.deepEqual(fileOps(cmd), [], cmd);
});

test('a file is named for its language, else its extension', () => {
  assert.deepEqual(['/r/a.ts', '/r/README.md', '/r/Cargo.lock', '/r/Makefile', '/r/.env'].map(fileType), ['TypeScript', 'Markdown', 'LOCK', 'File', 'File']);
});

test('a diff is read once per text and the same rows come back', () => {
  const text = '@@ -1,1 +1,1 @@\n- once\n+ twice';
  assert.equal(parseStepDiff(text), parseStepDiff(['@@ -1,1 +1,1 @@', '- once', '+ twice'].join('\n')));
});
