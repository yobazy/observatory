// What Home's Decide view left is taken over once (src/nebula/decideLeft.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { askHash } from '../src/nebula/askVersions.ts';
import { withPreselect } from '../src/nebula/confirmPick.ts';
import { takeOver } from '../src/nebula/decideLeft.ts';
import { draftStale, NO_ANSWER, outgoing, staleIn, withDraft, withPicks } from '../src/nebula/inboxAnswers.ts';
import { readCard } from '../src/nebula/replycard.ts';

const asking = (second = 'Push it?') => readCard(`**The header is ready.**\n\n**Needs you**\n1. Which one?  A Bold · B Quiet\n2. ${second}  A Yes · B No`);
const card = asking();
const looked = { of: card.asks.map(askHash).join('.'), n: 4, asks: card.asks.map((a) => ({ n: a.n, text: a.text, options: a.options })), pics: {}, changes: true };
const storage = (had) => {
  const kept = new Map(Object.entries(had));
  return { kept, getItem: (k) => kept.get(k) ?? null, removeItem: (k) => void kept.delete(k) };
};
const changing = (picks) => withDraft(withPicks(NO_ANSWER, card, 4, picks), card, 4, 'a warmer header');
const taken = (a, l = looked) => takeOver({ a }, storage({ 'observatory.home.looked': JSON.stringify({ a: l }) }), () => {}).a;

test('a change asked for on Home declines its options, whatever was picked or would be filled in', () => {
  assert.equal(card.asks.length, 2);
  for (const picks of [{}, { 1: 'A', 2: 'A' }]) {
    const got = taken(changing(picks));
    assert.deepEqual(withPreselect(got.picks, { 1: 'A', 2: 'A' }, true), { 1: 'decline', 2: 'decline' });
    assert.deepEqual([staleIn(card, 4, got), draftStale(card, 4, got)], [[], false]);
    const said = outgoing([], got);
    assert.match(said, /decline/);
    assert.match(said, /a warmer header/);
    assert.doesNotMatch(said, /\b[12] A\b/);
  }
  // An answer in words isn't lost: it goes along in the box.
  assert.equal(taken(changing({ 1: 'neither, a serif', 2: 'A' })).draft, 'a warmer header\nneither, a serif');
});

test('if the question changed since, neither the declining nor the words go unasked', () => {
  const got = taken(changing({ 1: 'A' }));
  const now = asking('Push it tonight?');
  assert.deepEqual(staleIn(now, 6, got), [1, 2]);
  assert.ok(draftStale(now, 6, got));
  // Answered in Decisions since: that answer stands.
  const since = withDraft(withPicks(NO_ANSWER, now, 6, { 1: 'B' }), now, 6, 'go on');
  assert.equal(taken(since).picks[1], 'B');
});

test('the rest is as it was, kept before the old records go, once', () => {
  const plain = changing({ 1: 'B' });
  const answers = { b: plain, c: { ...NO_ANSWER, picks: { 1: 'A' } } };
  const had = { 'observatory.home.looked': JSON.stringify({ b: { ...looked, changes: false }, c: looked }), 'observatory.home.later': '{}', 'observatory.home': '{"draft":"a task not sent"}' };
  const s = storage(had);
  const saved = [];
  const got = takeOver(answers, s, (a) => saved.push(a));
  assert.equal(got.b, plain);
  assert.equal(got.c, answers.c);
  assert.deepEqual(saved, [got]);
  // New task's words aren't its to touch.
  assert.deepEqual([...s.kept.keys()], ['observatory.home']);
  assert.equal(takeOver(got, s, () => assert.fail('saved again')), got);
});

test('storage that is full or unreadable loses nothing', () => {
  const full = storage({ 'observatory.home.looked': JSON.stringify({ a: looked }) });
  const got = takeOver({ a: changing({ 1: 'A' }) }, full, () => { throw new Error('full'); });
  assert.equal(got.a.picks[1], 'decline');
  assert.ok(full.getItem('observatory.home.looked'));
  const answers = { a: { ...NO_ANSWER, draft: 'words' } };
  for (const bad of ['not json', 'null', '[]', '{"a":null}', '{"a":{"changes":true}}', '{"a":{"changes":true,"of":"x","n":1,"asks":[null]}}']) assert.deepEqual(takeOver(answers, storage({ 'observatory.home.looked': bad }), () => {}), answers);
});
