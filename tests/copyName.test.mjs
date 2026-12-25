// What a checkout on no branch is called, when GitHub is asked about it, and
// which copies fold away (src/nebula/copyName.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyDue, copyFinished, copyName, dueCopies, goneName, keepCopy } from '../src/nebula/copyName.ts';

const wt = (folder, over = {}) => ({ id: 'w', branch: 'detached @ 6e20c94', path: `/data/build/${folder}`, project_id: 'p', is_main: false, ...over });
const facts = (number, state, over = {}) => ({ pr: number ? { number, state } : null, main: null, asked: true, at: 0, ...over });
const thread = (prompt) => ({ id: 'a', name: 'Thread', worktree_id: 'w', status: 'finished', unseen: false, archived: false, status_changed_at: 0, recent_prompts: [{ text: prompt, submitted_at: 0 }] });

test('a copy is named for its pull request and how that stands', () => {
  assert.equal(copyName(wt('x'), facts(596, 'merged')), 'Copy of #596, merged');
  assert.equal(copyName(wt('x'), facts(621, 'open')), 'Copy of #621, still open');
  assert.equal(copyName(wt('x'), facts(621, 'closed')), 'Copy of #621, closed');
  assert.equal(copyName(wt('x'), facts(0, '', { main: 'main' })), 'Copy of main');
  assert.equal(copyName(wt('shop', { is_main: true }), facts(596, 'merged')), 'Main checkout at 6e20c94');
  assert.equal(copyName(wt('x', { branch: 'fix-login' }), facts(596, 'merged')), 'fix-login');
});

test('having no pull request is said only once GitHub has answered', () => {
  assert.equal(copyName(wt('x')), 'Copy at 6e20c94');
  assert.equal(copyName(wt('x'), facts(0, '', { asked: false })), 'Copy at 6e20c94');
  assert.equal(copyName(wt('x'), facts(0, '')), 'Copy at 6e20c94, not in a pull request');
  assert.equal(copyName(wt('x', { branch: '(detached)' }), facts(0, '')), 'Copy on no branch');
});

test("a reviewer's copy is one its folder or its threads show to be that", () => {
  const merged = facts(596, 'merged');
  for (const folder of ['review-596', 'rev596', 'review-596-00663e6', 'review-pr-596']) assert.equal(copyName(wt(folder), merged), 'Reviewer’s copy of #596, merged', folder);
  assert.equal(copyName(wt('test-596'), merged), 'Test copy of #596, merged');
  for (const folder of ['review-12', 'review-panel', 'preview-596', 'rev5961', 'rev596a']) assert.equal(copyName(wt(folder), merged), 'Copy of #596, merged', folder);
  // Named for a review, and nothing says of what.
  assert.equal(copyName(wt('review-596')), 'Copy at 6e20c94');

  const review = thread('Review PR #596 and post your verdict');
  assert.equal(copyName(wt('x'), merged, [review]), 'Reviewer’s copy of #596, merged');
  assert.equal(copyName(wt('x'), merged, [thread('Review PR #12')]), 'Copy of #596, merged');
  assert.equal(copyName(wt('x'), merged, [thread('Review the open pull request')]), 'Copy of #596, merged', 'it names none');
  assert.equal(copyName(wt('x'), facts(0, '', { main: 'main' }), [thread('Review PR #12')]), 'Copy of main');
  // The builder's own checkout, which a reviewer joined.
  assert.equal(copyName(wt('x'), merged, [thread('Fix the login loop'), review]), 'Copy of #596, merged');
});

test('one that was cleaned up is named from what the log says', () => {
  const gone = { ...wt('review-596'), why: '#596 merged', threads: [] };
  assert.equal(goneName(gone), 'Reviewer’s copy of #596');
  assert.equal(goneName({ ...gone, why: 'everything in it is in main' }), 'Copy at 6e20c94');
  assert.equal(goneName({ ...gone, branch: 'cart-totals' }), 'cart-totals');
});

test('one question goes out per project, for what is new or can still change', () => {
  const at = (project_id, sha) => ({ project_id, branch: `detached @ ${sha}` });
  const trees = [at('p', 'aaaaaaa'), at('p', 'bbbbbbb'), at('p', 'ccccccc'), at('q', 'aaaaaaa'), { project_id: 'p', branch: 'main' }];
  const had = { 'p aaaaaaa': facts(1, 'merged'), 'p bbbbbbb': facts(2, 'open') };
  const due = (now) => [...dueCopies(trees, had, now)].map(([p, t]) => [p, t.map((w) => w.branch.slice(-7))]);
  assert.deepEqual(due(299_999), [['p', ['ccccccc']], ['q', ['aaaaaaa']]]);
  assert.deepEqual(due(300_000), [['p', ['bbbbbbb', 'ccccccc']], ['q', ['aaaaaaa']]]);
  assert.equal(copyDue(facts(1, 'closed'), 300_000), true, 'it can be opened again');
});

test('when GitHub is out of reach a merge is kept, and an open one is not called open', () => {
  const none = { pr: null, main: null };
  const after = (had) => keepCopy(had, none, false, 9);
  assert.deepEqual(after(facts(596, 'merged')).pr, { number: 596, state: 'merged' });
  assert.equal(copyName(wt('x'), after(facts(621, 'open'))), 'Copy of #621');
  assert.equal(copyName(wt('x'), after(undefined)), 'Copy at 6e20c94');
  assert.equal(copyName(wt('x'), keepCopy(facts(621, 'open'), none, true, 9)), 'Copy at 6e20c94, not in a pull request');
});

test('only a merged copy with nothing unsaved and nobody in it is finished', () => {
  const clean = { head: '6e20c94aaaa', staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
  const merged = facts(596, 'merged');
  const empty = { agents: {}, terminals: {} };
  const inside = (a) => ({ ...empty, agents: { a: { worktree_id: 'w', ...a } } });
  assert.equal(copyFinished(wt('x'), merged, clean, empty), true);
  assert.equal(copyFinished(wt('x'), merged, clean, inside({ archived: false })), false, 'a thread is in it');
  assert.equal(copyFinished(wt('x'), merged, clean, inside({ archived: true })), true, 'only an archived one is');
  assert.equal(copyFinished(wt('x'), merged, clean, { agents: {}, terminals: { t: { worktree_id: 'w' } } }), false, 'a shell is in it');
  assert.equal(copyFinished(wt('x'), merged, { ...clean, head: 'bbbbbbbbbb' }, empty), false, 'it has moved on');
  assert.equal(copyFinished(wt('x'), merged, { ...clean, untracked: 1 }, empty), false);
  assert.equal(copyFinished(wt('x'), merged, undefined, empty), false, 'git has not said');
  assert.equal(copyFinished(wt('x'), merged, { error: 'x' }, empty), false);
  assert.equal(copyFinished(wt('x'), facts(596, 'closed'), clean, empty), false);
  assert.equal(copyFinished(wt('x'), facts(0, '', { main: 'main' }), clean, empty), false);
  assert.equal(copyFinished(wt('x', { branch: 'fix' }), merged, clean, empty), false);
});
