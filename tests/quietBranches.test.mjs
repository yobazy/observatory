import test from 'node:test';
import assert from 'node:assert/strict';
import { branchLabel, nothingLeft } from '../src/nebula/quietBranches.ts';

const WT = { is_main: false };
const G = (o = {}) => ({
  branch: 'cart', head: 'aaa', upstream: 'origin/cart', upstreamGone: false, ahead: 0, behind: 0,
  staged: 0, unstaged: 0, untracked: 0, conflicted: 0, insertions: 0, deletions: 0, baseAhead: 0, lastCommit: null, ...o,
});
const PR = (state, headOid = 'aaa') => ({ kind: 'found', at: 0, pr: { state, headOid } });

test("a branch whose PR merged what's checked out has nothing left", () => {
  assert.equal(nothingLeft(WT, G({ baseAhead: 4 }), PR('merged')), true);
  assert.equal(nothingLeft(WT, G({ baseAhead: 4 }), PR('closed')), true);
});

test("work that isn't landed keeps a branch in sight", () => {
  assert.equal(nothingLeft(WT, G({ untracked: 1 }), PR('merged')), false, 'a new file');
  assert.equal(nothingLeft(WT, G({ conflicted: 1 }), undefined), false, 'a conflict');
  assert.equal(nothingLeft(WT, G({ ahead: 1 }), PR('merged')), false, 'a commit to push');
  assert.equal(nothingLeft(WT, G({ head: 'bbb' }), PR('merged')), false, 'commits since it merged');
  assert.equal(nothingLeft(WT, G({ baseAhead: 2 }), { kind: 'none', at: 0 }), false, 'pushed, no PR');
  assert.equal(nothingLeft(WT, G({ upstream: null, baseAhead: 2 }), undefined), false, 'never pushed');
  assert.equal(nothingLeft(WT, G(), PR('open')), false, 'an open PR');
  assert.equal(nothingLeft(WT, G(), PR('draft')), false, 'a draft PR');
});

test("a branch git can't vouch for, and the main checkout, stay in sight", () => {
  assert.equal(nothingLeft(WT, undefined, undefined), false);
  assert.equal(nothingLeft(WT, { error: 'The folder is gone', missing: true }, undefined), false);
  assert.equal(nothingLeft(WT, G({ baseAhead: null }), undefined), false);
  assert.equal(nothingLeft({ is_main: true }, G(), undefined), false);
});

test("a checkout on no branch, or level with main, has nothing left", () => {
  assert.equal(nothingLeft(WT, G({ branch: null, upstream: null, baseAhead: 3 }), undefined), true);
  assert.equal(nothingLeft(WT, G({ behind: 7 }), { kind: 'none', at: 0 }), true);
});

test("a moment's branch reads as when it was marked, in your time; others keep their name", () => {
  assert.equal(branchLabel('moment-2026-12-18t03-49-47-118z', 'America/New_York'), 'Moment Dec 17, 10:49 PM');
  assert.equal(branchLabel('moment-2026-12-18t03-49-47-118z', 'UTC'), 'Moment Dec 18, 3:49 AM');
  assert.equal(branchLabel('moment-capture-calm'), 'moment-capture-calm');
  assert.equal(branchLabel('moment-2026-99-18t03-49-47-118z'), 'moment-2026-99-18t03-49-47-118z');
});
