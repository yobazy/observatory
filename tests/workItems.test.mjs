import test from 'node:test';
import assert from 'node:assert/strict';
import { asksReview, itemsOf, prAsked, primaryOf, reviewsForAgents, speakers, workGroups } from '../src/nebula/workItems.ts';

const REVIEW = (n) => `Review PR #${n} (https://github.com/acme/shop/pull/${n}) as a fresh reviewer: read the diff, look for correctness bugs and breaks in this project's rules…`;
/** A thread; `m` is the minute it was started, and its first prompt's time. */
const t = (id, m, prompt, over = {}) => ({ id, worktree_id: 'w1', name: id, status: 'finished', unseen: false, archived: false, status_changed_at: m, recent_prompts: prompt === null ? [] : [{ text: prompt, submitted_at: m }], ...over });
const trees = { w1: { id: 'w1', project_id: 'p', is_main: false }, w2: { id: 'w2', project_id: 'p', is_main: false }, main: { id: 'main', project_id: 'p', is_main: true } };
const facts = (over = {}) => ({ worktrees: trees, prOf: (w) => ({ w1: 12, w2: 13 })[w] ?? null, byYou: () => false, ...over });
/** The groups as [builder, ...reviewers], in the threads' order. */
const grouped = (threads, over) => [...new Set(workGroups(threads, facts(over)).values())].map((g) => [g.builder, ...g.reviewers]);
const items = (threads, asks, over) => itemsOf(threads, workGroups(threads, facts(over)), asks);

test('a review brief is told from other work that mentions a review', () => {
  for (const p of [REVIEW(12), 'Please do a fresh, independent review of the diff', 'You are the reviewer for PR #482 in yobazy/observatory.', 'Re-review PR 12', '<pasted_content id="1"> Review PR #12']) assert.equal(asksReview(p), true, p);
  for (const p of ['Add a review panel to the PR page', 'Address the review comments on #12', 'Review the comments on PR #12 and fix each one', 'Fix what the reviewer found on #12', 'Reviewing is slow, make it faster', 'You are building the reviewer list']) assert.equal(asksReview(p), false, p);
  assert.equal(prAsked(REVIEW(12)), 12);
  assert.equal(prAsked('Review this branch'), null);
});

test('a builder and its reviewers are one item, the reviewers in order', () => {
  assert.deepEqual(grouped([t('build', 1, 'Fix the cart'), t('r2', 9, REVIEW(12)), t('r1', 5, REVIEW(12))]), [['build', 'r1', 'r2']]);
});

test('a second worker on the branch keeps its own row, whoever started it', () => {
  const two = [t('build', 1, 'Fix the cart'), t('tests', 5, 'Write the tests')];
  assert.deepEqual(grouped(two), [['build'], ['tests']]);
  assert.deepEqual(grouped(two, { startedBy: (id) => (id === 'tests' ? 'build' : null) }), [['build'], ['tests']]);
  // A title that reads like a review isn't one when its brief says otherwise.
  assert.deepEqual(grouped([two[0], t('tests', 5, 'Write the tests', { name: 'Review Panel Tests' })]), [['build'], ['tests']]);
});

test('with two workers, a reviewer goes with the one that started it, else the last before it', () => {
  const threads = [t('build', 1, 'Fix the cart'), t('second', 5, 'Write the tests'), t('rev', 9, REVIEW(12)), t('late', 20, 'Tidy up')];
  assert.deepEqual(grouped(threads), [['build'], ['second', 'rev'], ['late']]);
  assert.deepEqual(grouped(threads, { startedBy: (id) => (id === 'rev' ? 'build' : null) }), [['build', 'rev'], ['second'], ['late']]);
  // Started by the last reviewer: still the first one's builder.
  const chain = { rev: 'rev0', rev0: 'build' };
  assert.deepEqual(grouped([...threads, t('rev0', 7, REVIEW(12))], { startedBy: (id) => chain[id] ?? null }), [['build', 'rev0', 'rev'], ['second'], ['late']]);
});

test('reviewers with no builder left are one item of their own', () => {
  const [g] = items([t('r1', 5, REVIEW(12)), t('r2', 9, REVIEW(12))]);
  assert.deepEqual([g.builder, g.lead.id, g.reviewers.map((r) => r.id)], [null, 'r2', ['r1', 'r2']]);
  // Its builder put away: the reviewer still shows, in a list without it.
  const all = [t('build', 1, 'Fix', { archived: true }), t('rev', 5, REVIEW(12))];
  const [open] = itemsOf([all[1]], workGroups(all, facts()));
  assert.deepEqual([open.builder, open.lead.id, open.group.builder], [null, 'rev', 'build']);
});

test('a reviewer elsewhere belongs to the pull request it was asked about', () => {
  const build = t('build', 1, 'Fix the cart');
  assert.deepEqual(grouped([build, t('rev', 5, REVIEW(12), { worktree_id: 'main' })]), [['build', 'rev']]);
  assert.deepEqual(grouped([build, t('other', 2, 'Search', { worktree_id: 'w2' }), t('rev', 5, REVIEW(13))]), [['build'], ['other', 'rev']]);
  // Another pull request altogether, and one reviewer that goes through many.
  assert.deepEqual(grouped([build, t('rev', 5, REVIEW(99))]), [['build'], [null, 'rev']]);
  const standing = t('rev', 5, REVIEW(12), { worktree_id: 'main' });
  standing.recent_prompts.push({ text: REVIEW(13), submitted_at: 6 });
  assert.deepEqual(grouped([build, standing]), [['build'], [null, 'rev']]);
});

test('with no prompt kept, a title counts only beside another fact', () => {
  const threads = [t('build', 1, 'Fix the cart'), t('rev', 5, null, { name: 'Review Cart Fix PR' })];
  assert.deepEqual(grouped(threads), [['build', 'rev']]);
  assert.deepEqual(grouped(threads, { prOf: () => null }), [['build'], ['rev']]);
  assert.deepEqual(grouped(threads, { prOf: () => null, startedBy: (id) => (id === 'rev' ? 'build' : null) }), [['build', 'rev']]);
});

test('threads on the main checkout are never put together by branch', () => {
  const on = { worktree_id: 'main' };
  assert.deepEqual(grouped([t('a', 1, 'Fix', on), t('b', 5, 'Review the diff', on)]), [['a'], [null, 'b']]);
});

test('whichever thread needs you, the row says so and opens it', () => {
  const pair = (b, r) => [t('build', 1, 'Fix', b), t('rev', 5, REVIEW(12), r)];
  // The review one you started, so all it says is for you.
  const row = (b, r, asks) => {
    const [i] = items(pair(b, r), asks, { byYou: (id) => id === 'rev' });
    return [i.lead.id, i.opens.id, i.speaks.id, i.asks[0]?.ask ?? null];
  };
  assert.deepEqual(row({}, {}), ['build', 'build', 'build', null]);
  assert.deepEqual(row({ status: 'running' }, { status: 'needs_feedback' }), ['build', 'rev', 'rev', 'waiting']);
  assert.deepEqual(row({ status: 'needs_feedback' }, { status: 'running' }), ['build', 'build', 'build', 'waiting']);
  assert.deepEqual(row({}, { status: 'terminated', unseen: true }), ['build', 'rev', 'rev', 'failed']);
  assert.deepEqual(row({ unseen: true }, {}, { asks: (id) => id === 'rev' }), ['build', 'rev', 'rev', 'asks']);
  // A review you haven't read marks the row; one that said something's left
  // opens, until the builder is at work on it again.
  const left = { open: () => true };
  assert.deepEqual(row({}, { unseen: true }), ['build', 'rev', 'rev', 'unread']);
  assert.deepEqual(row({}, { unseen: true }, left), ['build', 'rev', 'rev', 'asks']);
  assert.deepEqual(row({ status: 'running' }, { unseen: true }, left), ['build', 'rev', 'build', 'asks']);
  assert.deepEqual(row({ status: 'running', status_changed_at: 9 }, { unseen: true }, left), ['build', 'build', 'build', 'unread']);
  // Both waiting: neither is lost.
  const [both] = items(pair({ status: 'needs_feedback' }, { status: 'needs_feedback' }));
  assert.deepEqual(both.asks.map((a) => a.thread.id), ['build', 'rev']);
});

test('counts are of items: a builder and its reviewer both working is one', () => {
  const threads = [t('build', 1, 'Fix', { status: 'running' }), t('rev', 5, REVIEW(12), { status: 'running' }), t('other', 2, 'Search', { worktree_id: 'w2', status: 'running' })];
  assert.deepEqual(speakers(threads, workGroups(threads, facts())).map((a) => a.id), ['build', 'other']);
});

test('the pull request is told of the item that was reviewed, else the first worker', () => {
  const primary = (threads) => primaryOf('w1', workGroups(threads, facts()).values())?.builder;
  const two = [t('build', 1, 'Fix the cart'), t('tests', 5, 'Write the tests')];
  assert.equal(primary(two), 'build');
  assert.equal(primary([...two, t('rev', 9, REVIEW(12))]), 'tests');
  assert.equal(primary([]), undefined);
});

test('work that starts with the word review is work', () => {
  for (const p of ['Review the onboarding flow and fix what is broken', 'Review queue: build it', 'Code review tooling: add a diff view', 'do a final review of the diff, then push', 'Review PR #12 (https://github.com/acme/shop/pull/12) and fix what you find', 'Review the changes and update the docs', 'Review the changes page and improve it', 'Review the diff view: it flickers', 'Review our branch picker, it is slow']) assert.equal(asksReview(p), false, p);
  for (const p of ['Review PR #12 and merge it if it passes', 'Review the diff and add a comment with your verdict', 'Review https://github.com/o/r/pull/12', 'Re-review: PR #12 after the fixes', 'Fresh review. PR #12 on branch x', 'Do a fresh review of the work on one-row-stages', 'Please do an independent review of #12 and fix nothing', 'Review this branch: read it, then say what to fix', 'Do a full review of the changes on this branch']) assert.equal(asksReview(p), true, p);
});

test('with its first prompt no longer kept, a builder stays one and a reviewer goes by its title', () => {
  const many = (first) => [{ text: first, submitted_at: 50 }, ...Array.from({ length: 9 }, (_, i) => ({ text: 'go on', submitted_at: 51 + i }))];
  const build = t('build', 1, null, { name: 'Cart Sync', recent_prompts: many(REVIEW(12)) });
  const rev = t('rev', 5, null, { name: 'Review Cart Sync PR', recent_prompts: many('and the tests?') });
  assert.deepEqual(grouped([build, rev]), [['build', 'rev']]);
  assert.deepEqual(grouped([build, { ...rev, name: 'Review Panel' }]), [['build'], ['rev']]);
  assert.deepEqual(grouped([build, { ...rev, name: 'Review Panel' }], { startedBy: () => 'lead' }), [['build'], ['rev']]);
});

test('with the work read, a click reaches the review you haven\'t, unless it left nothing', () => {
  const pair = [t('build', 1, 'Fix the cart'), t('rev', 5, REVIEW(12), { unseen: true })];
  const yours = { byYou: () => true };
  assert.equal(items(pair, {}, yours)[0].opens.id, 'rev');
  assert.equal(items(pair, { settled: () => true }, yours)[0].opens.id, 'build');
  assert.equal(items([{ ...pair[0], unseen: true }, pair[1]], {}, yours)[0].opens.id, 'build');
  // One that finished for the builder is the builder's to read (S188).
  assert.equal(items(pair)[0].opens.id, 'build');
});

test('a review another agent asked for only asks something of you when it is stuck (S188)', () => {
  const build = t('build', 1, 'Fix the cart');
  // About another branch's pull request: a row of its own, and still the builder's to read.
  const rev = (over = {}) => t('rev', 5, REVIEW(99), { unseen: true, ...over });
  const says = { asks: () => true, open: () => true };
  const asks = (r, over) => items([build, r], says, over).find((i) => i.threads.some((x) => x.id === 'rev')).asks.filter((a) => a.thread.id === 'rev').map((a) => a.ask);
  assert.deepEqual(asks(rev()), []);
  assert.deepEqual(asks(rev({ status: 'needs_feedback' })), ['waiting']);
  assert.deepEqual(asks(rev({ status: 'terminated' })), ['failed']);
  assert.deepEqual(asks(rev(), { byYou: (id) => id === 'rev' }), ['asks']);
  // On the phone nothing says which you started, so none is hidden.
  assert.deepEqual(asks(rev(), { byYou: undefined }), ['asks']);
});

test('whose a review is: the record says, else the open work beside it, else you (S188)', () => {
  const forAgents = (threads, over) => [...reviewsForAgents(threads, facts(over))];
  const build = t('build', 1, 'Fix the cart');
  const rev = t('rev', 5, REVIEW(12));
  assert.deepEqual(forAgents([build, rev]), ['rev']);
  assert.deepEqual(forAgents([build, rev], { byYou: () => true }), []);
  // Nobody at work there to read it, or on the main checkout, where anyone's threads are.
  assert.deepEqual(forAgents([rev]), []);
  assert.deepEqual(forAgents([{ ...build, archived: true }, rev]), []);
  assert.deepEqual(forAgents([{ ...build, status: 'terminated' }, rev]), []);
  assert.deepEqual(forAgents([t('late', 9, 'Fix the cart'), rev]), []);
  const main = { worktree_id: 'main' };
  assert.deepEqual(forAgents([{ ...build, ...main }, { ...rev, ...main }]), []);
  assert.deepEqual(forAgents([{ ...build, ...main }, { ...rev, ...main }], { startedBy: () => 'lead' }), ['rev']);
  // Another thread's messages leave it that agent's; yours make it yours.
  const then = (text) => ({ ...rev, recent_prompts: [...rev.recent_prompts, { text, submitted_at: 6 }] });
  assert.deepEqual(forAgents([build, then('<pasted_content id="85ab"> [question from session "Fix Cart"] Is it done?')]), ['rev']);
  assert.deepEqual(forAgents([build, then('Re-review the diff, it changed')]), []);
  assert.deepEqual(forAgents([build, then('what about the empty cart?')]), []);
  // Work isn't a review, whoever started it.
  assert.deepEqual(forAgents([build, t('tests', 5, 'Write the tests')], { startedBy: () => 'build' }), []);
});
