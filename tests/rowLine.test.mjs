import test from 'node:test';
import assert from 'node:assert/strict';
import { homeShort, rowDetail, startedAt } from '../src/nebula/rowLine.ts';

const A = (status, prompts = []) => ({ status, recent_prompts: prompts.map((text, i) => ({ text, submitted_at: 1000 + i })) });

test("a worktree under a Mac or Linux home folder is written from ~", () => {
  assert.equal(homeShort('/Users/sam/code/shop/.worktrees/cart'), '~/code/shop/.worktrees/cart');
  assert.equal(homeShort('/home/sam/code/shop'), '~/code/shop');
  assert.equal(homeShort('/Users/sam'), '~');
});

test("a path outside a home folder stays as it is", () => {
  assert.equal(homeShort('/opt/repos/shop'), '/opt/repos/shop');
  assert.equal(homeShort('/Users'), '/Users');
  assert.equal(homeShort('/Volumes/home/sam/shop'), '/Volumes/home/sam/shop');
  assert.equal(homeShort('/homework/sam/shop'), '/homework/sam/shop');
});

test("a working thread's second line is its CLI's line, before its prompt", () => {
  assert.equal(rowDetail(A('running', ['fix the cart']), 'Running tests', null, 'cart'), 'Running tests');
  assert.equal(rowDetail(A('needs_feedback', ['fix the cart']), 'Allow npm test?', null, 'cart'), 'Allow npm test?');
});

test("a finished thread's second line ignores a stale CLI line for its report, then its latest prompt", () => {
  assert.equal(rowDetail(A('finished', ['first', 'latest']), 'Running tests', null, 'cart'), 'latest');
  assert.equal(rowDetail(A('finished', ['latest']), null, 'done: cart totals fixed', 'cart'), 'done: cart totals fixed');
});

test("a thread with nothing said yet falls back to its branch", () => {
  assert.equal(rowDetail(A('finished'), null, null, 'cart'), 'cart');
  assert.equal(rowDetail(A('finished'), null, null, undefined), '');
});

test("a thread started at its oldest prompt kept, in ms whichever unit nebula sent", () => {
  assert.equal(startedAt([]), null);
  assert.equal(startedAt([{ text: 'b', submitted_at: 1_700_000_100 }, { text: 'a', submitted_at: 1_700_000_000 }]), 1_700_000_000_000);
  assert.equal(startedAt([{ text: 'a', submitted_at: 1_700_000_000_000 }]), 1_700_000_000_000);
});

test("a pasted prompt's second line is its words, without the paste's tags", () => {
  const text = '<pasted_content id="777b">\nFree disk on pc\n</pasted_content id="777b">\n\nthen report';
  assert.equal(rowDetail(A('finished', [text]), null, null, 'cart'), 'Free disk on pc then report');
  assert.equal(rowDetail(A('finished', ['<pasted_content id="1"></pasted_content>']), null, null, 'cart'), 'cart');
});
