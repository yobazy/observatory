import test from 'node:test';
import assert from 'node:assert/strict';

const { capPatch, capList, buildCommitPrompt, buildPrPrompt, parseCommit, parsePr, noDashes, commitWith, PATCH_BUDGET } =
  await import('../src/nebula/drafting.ts');

const file = (name, lines) => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n${Array.from({ length: lines }, (_, i) => `+line ${i} of ${name}`).join('\n')}\n`;

const ctx = (over = {}) => ({
  branch: 'fix-login',
  base: 'main',
  staged: true,
  files: 'M\tsrc/login.ts',
  patch: file('src/login.ts', 3),
  patch_too_large: false,
  commits: '- Fix the redirect',
  template: null,
  ...over,
});

test('a patch that fits is sent whole', () => {
  const p = file('a.ts', 5);
  assert.equal(capPatch(p, 10_000), p);
});

test('an oversize patch gives every file a fair share, a small one whole, cut at a line', () => {
  const small = file('small.ts', 2);
  const big1 = file('big1.ts', 2000);
  const big2 = file('big2.ts', 2000);
  const out = capPatch(small + big1 + big2, 4000);
  assert.ok(out.length <= 4000 + 200, `${out.length}`);
  assert.ok(out.startsWith(small), 'the small file is whole');
  assert.ok(out.includes('diff --git a/big1.ts') && out.includes('diff --git a/big2.ts'), 'both big files keep a share');
  const notes = out.match(/\.\.\.\(diff truncated, \d+ characters omitted\)/g);
  assert.equal(notes.length, 2);
  // Every kept line is whole.
  for (const line of out.split('\n')) assert.ok(line === '' || /^(diff|---|\+\+\+|\+line \d+ of \S+|\.\.\.\(diff)/.test(line), line);
});

test('a patch of so many files that their notes alone pass the budget is still cut to it', () => {
  const many = Array.from({ length: 400 }, (_, i) => file(`f${i}.ts`, 20)).join('');
  const out = capPatch(many, 4000);
  assert.ok(out.length <= 4000, `${out.length}`);
  assert.match(out, /\n\.\.\.\(diff truncated, \d+ characters omitted\)\n$/);
});

test('a long file list keeps its first lines and says how many more', () => {
  const list = Array.from({ length: 500 }, (_, i) => `M\tsrc/file${i}.ts`).join('\n');
  const out = capList(list, 200);
  assert.ok(out.length < 260);
  assert.match(out, /\n…and \d+ more files$/);
  const kept = out.split('\n').length - 1;
  assert.equal(out.endsWith(`…and ${500 - kept} more files`), true);
  assert.equal(capList('A\tx', 200), 'A\tx');
});

test('the commit prompt names what it describes, the rules, the files and the patch', () => {
  const p = buildCommitPrompt(ctx());
  assert.match(p, /^Write a git commit message for the staged changes below/);
  assert.match(p, /at most 72 characters/);
  assert.match(p, /Don't use em dashes/);
  assert.match(p, /Files:\nM\tsrc\/login\.ts/);
  assert.match(p, /\+line 0 of src\/login\.ts/);
  assert.match(buildCommitPrompt(ctx({ staged: false })), /all the uncommitted changes/);
});

test('a diff too large to read is left out, and the prompt says to work from the files', () => {
  const p = buildCommitPrompt(ctx({ patch: '', patch_too_large: true }));
  assert.match(p, /Patch:\n\(too large to include/);
  assert.ok(buildCommitPrompt(ctx({ patch: file('x', 50_000) })).length < PATCH_BUDGET + 3000);
});

test('the PR prompt asks for JSON, keeps the template, and lists commits and files', () => {
  const p = buildPrPrompt(ctx({ template: '## Why\n\n## How to test' }));
  assert.match(p, /Reply with JSON only/);
  assert.match(p, /keep every heading and checklist/);
  assert.match(p, /Template:\n## Why\n\n## How to test/);
  assert.match(p, /Branch: fix-login into main/);
  assert.match(p, /Commits:\n- Fix the redirect/);
  assert.doesNotMatch(buildPrPrompt(ctx()), /Template:/);
});

test('a commit reply loses its wrapping, list marker and trailing period', () => {
  assert.equal(parseCommit('```\n- Fix the login redirect.\n\nIt looped on expired sessions.\n```'), 'Fix the login redirect\n\nIt looped on expired sessions.');
  assert.equal(parseCommit("Here's the commit message:\nFix the redirect"), 'Fix the redirect');
  assert.equal(parseCommit('<think>hmm</think>\nFix it'), 'Fix it');
  assert.equal(parseCommit('Fix the cart — it lost items'), 'Fix the cart, it lost items');
  assert.equal(parseCommit('   '), null);
});

test('a PR reply is read as JSON, or as title and body text when it isn\'t', () => {
  assert.deepEqual(parsePr('Sure:\n```json\n{"title": "Fix the login redirect.", "body": "It looped — now it doesn\'t."}\n```'), {
    title: 'Fix the login redirect',
    body: "It looped, now it doesn't.",
  });
  assert.deepEqual(parsePr('# Fix the redirect\n\nIt looped.'), { title: 'Fix the redirect', body: 'It looped.' });
  assert.deepEqual(parsePr('{"title": "", "body": "x"}'), null);
  assert.equal(parsePr(''), null);
});

test('no em dashes, and Commit & push carries the message as written', () => {
  assert.equal(noDashes('a — b–c — d'), 'a, b–c, d');
  assert.equal(commitWith('Commit it.', ' Fix it\n'), 'Commit it.\n\nUse this commit message, as written:\n\nFix it');
});
