// What Home's Decide view left is taken over once (src/nebula/decideLeft.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { takeOver } from '../src/nebula/decideLeft.ts';
import { draftStale, NO_ANSWER, outgoing } from '../src/nebula/inboxAnswers.ts';

const card = { body: '', asksNote: '', details: null, images: [], asks: [{ n: 1, text: 'Which one?', options: [{ letter: 'A', label: 'Bold' }, { letter: 'B', label: 'Quiet' }] }] };
const storage = (had) => {
  const kept = new Map(Object.entries(had));
  return { kept, getItem: (k) => kept.get(k) ?? null, removeItem: (k) => void kept.delete(k) };
};

test('a change asked for on Home stays, and never goes with a pick unasked; the rest is as it was', () => {
  const plain = { ...NO_ANSWER, picks: { 1: 'B' }, draft: 'less white space' };
  const answers = { a: { ...NO_ANSWER, draft: 'a warmer header' }, b: plain, c: { ...NO_ANSWER, picks: { 1: 'A' } } };
  const s = storage({
    'observatory.home.looked': JSON.stringify({ a: { changes: true }, b: { changes: false }, c: { changes: true } }),
    'observatory.home.later': '{"b":{"until":"2027-01-01T09:00","of":"x","at":1}}',
    'observatory.home': '{"draft":"a task not sent"}',
  });
  const saved = [];
  const got = takeOver(answers, s, (a) => saved.push(a));
  assert.equal(got.a.draft, 'None of these yet. What to change: a warmer header');
  assert.ok(draftStale(card, 4, got.a));
  assert.equal(got.b, plain);
  assert.equal(got.c, answers.c);
  assert.match(outgoing([], got.b), /less white space/);
  // Kept before the old records went, and only once; New task's words aren't its to touch.
  assert.deepEqual(saved, [got]);
  assert.deepEqual([...s.kept.keys()], ['observatory.home']);
  assert.equal(takeOver(got, s, () => assert.fail('saved again')), got);
});

test('records it cannot read lose nothing', () => {
  const answers = { a: { ...NO_ANSWER, draft: 'words' } };
  for (const bad of ['not json', 'null', '[]', '{"a":null}']) assert.deepEqual(takeOver(answers, storage({ 'observatory.home.looked': bad }), () => {}), answers);
});
