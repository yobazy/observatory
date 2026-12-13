import test from 'node:test';
import assert from 'node:assert/strict';

const data = new Map();
globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };

const { workBase, fromOptions, prBranch, startPlan } = await import('../src/nebula/startFrom.ts');
const { withStack, MAX_STACKS } = await import('../src/nebula/stacks.ts');
const { saveCard, patchCard, reloadCards, cardFor, draftCard } = await import('../src/nebula/cards.ts');

// ---- the base new work starts from ----

test("a project's base is used over the setting", () => {
  assert.deepEqual(workBase({ startFrom: 'develop' }, 'master'), { ref: 'develop', from: 'project' });
});

test('without a project base the global setting is used', () => {
  assert.deepEqual(workBase({}, 'master'), { ref: 'master', from: 'settings' });
  assert.deepEqual(workBase(null, ' master '), { ref: 'master', from: 'settings' });
  assert.deepEqual(workBase({ startFrom: '  ' }, 'master'), { ref: 'master', from: 'settings' });
});

test("with neither it is origin's default, which nebula picks when given none", () => {
  assert.deepEqual(workBase(undefined, ''), { ref: null, from: 'origin' });
  assert.deepEqual(workBase({}, undefined), { ref: null, from: 'origin' });
  // A setting that isn't text (an old config) is no base.
  assert.deepEqual(workBase({}, 3), { ref: null, from: 'origin' });
});

test("a project's base is kept on its card through other saves, and cleared when set back to Default", () => {
  const blank = draftCard({ files: [], isGitRepo: true });
  patchCard('p1', { startFrom: ' develop ' }, blank);
  patchCard('p1', { pushAfterTurn: true }, blank);
  reloadCards();
  assert.equal(cardFor('p1').startFrom, 'develop');
  assert.deepEqual(workBase(cardFor('p1'), 'master'), { ref: 'develop', from: 'project' });
  patchCard('p1', { startFrom: undefined }, blank);
  reloadCards();
  assert.equal('startFrom' in cardFor('p1'), false);
  // A card from before the field reads as Default.
  saveCard('p2', blank);
  reloadCards();
  assert.deepEqual(workBase(cardFor('p2'), ''), { ref: null, from: 'origin' });
});

// ---- the From list ----

const prs = [
  { number: 42, title: 'Fix the cart total', url: 'https://github.com/acme/shop/pull/42', head: 'fix-cart', fork: false, owner: 'acme', isDraft: false },
  { number: 7, title: 'Dark mode', url: 'https://github.com/acme/shop/pull/7', head: 'main', fork: true, owner: 'givemeurhats', isDraft: true },
];
const input = (over = {}) => ({
  base: { ref: null, from: 'origin' },
  originDefault: 'main',
  originBranches: ['main', 'release', 'fix-cart', 'HEAD'],
  agentBranches: [
    { branch: 'login-redirect', threads: ['Login fix', 'Tests'] },
    { branch: 'empty-one', threads: [] },
  ],
  prs,
  ...over,
});
const rows = (opts) => opts.map((o) => [o.kind, o.label, o.hint]);

test("the From list is the base, origin's branches, agent branches, then pull requests", () => {
  assert.deepEqual(rows(fromOptions(input())), [
    ['base', 'main', "origin's default branch"],
    ['branch', 'release', 'on origin'],
    ['branch', 'fix-cart', 'on origin'],
    ['agent', 'login-redirect', 'stack on Login fix, Tests'],
    ['agent', 'empty-one', 'stack on this branch'],
    ['pr', '#42 Fix the cart total', 'fix-cart'],
    ['pr', '#7 Dark mode', 'givemeurhats/main · draft'],
  ]);
});

test("the base row names where the base came from, and origin's own copy isn't listed twice", () => {
  const project = fromOptions(input({ base: { ref: 'release', from: 'project' } }));
  assert.deepEqual(rows(project).slice(0, 3), [
    ['base', 'release', "this project's base"],
    ['branch', 'main', 'on origin'],
    ['branch', 'fix-cart', 'on origin'],
  ]);
  const settings = fromOptions(input({ base: { ref: 'develop', from: 'settings' } }));
  assert.deepEqual(rows(settings)[0], ['base', 'develop', 'the base in Settings']);
  // Origin's default not known yet (no origin, or not read): said in words.
  const unknown = fromOptions(input({ originDefault: null, originBranches: [] }));
  assert.deepEqual(rows(unknown)[0], ['base', "origin's default branch", "origin's default branch"]);
});

test('typing filters on every word, across labels and hints', () => {
  assert.deepEqual(rows(fromOptions(input({ query: 'cart' }))), [
    ['branch', 'fix-cart', 'on origin'],
    ['pr', '#42 Fix the cart total', 'fix-cart'],
  ]);
  assert.deepEqual(rows(fromOptions(input({ query: 'LOGIN tests' }))), [['agent', 'login-redirect', 'stack on Login fix, Tests']]);
  assert.deepEqual(rows(fromOptions(input({ query: '#7' }))), [['pr', '#7 Dark mode', 'givemeurhats/main · draft']]);
  assert.deepEqual(fromOptions(input({ query: 'nothing like it' })), []);
});

test("a fan-out's list has no pull requests", () => {
  assert.equal(fromOptions(input({ prs: null })).filter((o) => o.kind === 'pr').length, 0);
});

// ---- what a pick starts ----

test("an agent branch is stacked on from its local tip, and says what it's on top of", () => {
  const agent = fromOptions(input()).find((o) => o.kind === 'agent');
  assert.deepEqual(startPlan(agent, 'login-redirect-2'), {
    via: 'worktree',
    branch: 'login-redirect-2',
    base: 'refs/heads/login-redirect',
    onTopOf: 'login-redirect',
  });
});

test("a branch or the base cuts a new branch from it; the default base is nebula's pick", () => {
  const [base, release] = fromOptions(input());
  assert.deepEqual(startPlan(base, 'cart'), { via: 'worktree', branch: 'cart', base: null });
  assert.deepEqual(startPlan(release, 'cart'), { via: 'worktree', branch: 'cart', base: 'release' });
});

test("a pull request starts on its own branch, a fork's under its owner's name", () => {
  const [same, fork] = fromOptions(input()).filter((o) => o.kind === 'pr');
  assert.deepEqual(startPlan(same, 'ignored'), { via: 'pr', head: 'fix-cart', url: 'https://github.com/acme/shop/pull/42' });
  assert.deepEqual(startPlan(fork, 'ignored'), { via: 'pr', head: 'givemeurhats/main', url: 'https://github.com/acme/shop/pull/7' });
  assert.equal(prBranch({ head: 'x', fork: true, owner: '' }), 'x');
});

// ---- the record of stacked worktrees ----

test('a stacked worktree is recorded, keeping the others, the oldest going past the cap', () => {
  assert.deepEqual(withStack({ a: 'main-x' }, 'b', 'feat'), { a: 'main-x', b: 'feat' });
  assert.deepEqual(withStack({ a: 'one', b: 'feat' }, 'a', 'two'), { b: 'feat', a: 'two' });
  let rec = {};
  for (let i = 0; i < MAX_STACKS + 2; i++) rec = withStack(rec, `w${i}`, 'x');
  assert.equal(Object.keys(rec).length, MAX_STACKS);
  assert.equal(rec.w0, undefined);
  assert.equal(rec[`w${MAX_STACKS + 1}`], 'x');
});
