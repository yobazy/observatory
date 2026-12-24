import test from 'node:test';
import assert from 'node:assert/strict';
import { daysOf, going, matching, ruleFor, unseenOf } from '../src/nebula/autocleanRules.ts';

const NOW = 2_000_000_000_000;
const ago = (days) => NOW - days * 24 * 60 * 60_000;
const OFF = { merged: false, unchanged: false, idleDays: null };
const match = (worktree, over = {}) => ({ worktree, path: `/r/${worktree}`, branch: worktree, project: 'shop', head: 'c1', merged: false, unchanged: false, quiet: null, ...over });

const ALL = [
  match('landed', { merged: true, quiet: ago(40) }),
  match('empty', { unchanged: true, quiet: ago(2) }),
  match('old-empty', { unchanged: true, quiet: ago(90) }),
  match('old', { quiet: ago(35) }),
  match('older', { quiet: ago(60) }),
];
const names = (l) => l.map((m) => m.worktree);

test('a rule takes only what fits it, and only while it is on', () => {
  const by = (rules) => names(going(ALL, { ...OFF, ...rules }, NOW));
  assert.deepEqual(by({}), []);
  assert.deepEqual(by({ merged: true }), ['landed']);
  assert.deepEqual(by({ unchanged: true }), ['empty', 'old-empty']);
  assert.deepEqual(by({ idleDays: 60 }), ['old-empty', 'older']);
  assert.equal(ruleFor(match('new', { unchanged: true, quiet: ago(0.5) }), { ...OFF, unchanged: true }, NOW), null);
});

test('each worktree is counted under one rule, on or off, the longest quiet first', () => {
  const count = (rule, rules = OFF) => names(matching(ALL, rule, rules, NOW));
  assert.deepEqual(count('merged'), ['landed']);
  assert.deepEqual(count('unchanged'), ['old-empty', 'empty']);
  assert.deepEqual(count('idle'), ['older', 'old']);
  assert.deepEqual(count('idle', { ...OFF, idleDays: 50 }), ['older']);
});

test('one you were not shown waits, unless its work merged', () => {
  const rules = { merged: true, unchanged: false, idleDays: 30 };
  assert.deepEqual(names(unseenOf(ALL, ['landed', 'old', 'empty'], rules, NOW)), ['old']);
  assert.deepEqual(unseenOf(ALL, ['old'], OFF, NOW), []);
});

test('days are a whole number from 1; anything else is not one', () => {
  assert.equal(daysOf('45'), 45);
  for (const text of ['', ' ', '0', '-3', '2.5', '9999', 'x']) assert.equal(daysOf(text), null, text);
});
