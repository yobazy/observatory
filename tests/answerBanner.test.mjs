import test from 'node:test';
import assert from 'node:assert/strict';
import { answerIn } from '../src/nebula/answerBanner.ts';
import { heard, tuck } from '../src/nebula/petAsks.ts';
import { petHears, petListens, tellPet } from '../src/nebula/petHeard.ts';

const you = (n, text) => ({ n, kind: 'you', text, at: n });
const said = (n, text) => ({ n, kind: 'claude', text, at: n });

test("the assistant's banner has its answer, once its turn is over", () => {
  const entries = [you(1, 'is the build green?'), said(2, 'Let me look.'), { n: 3, kind: 'steps', text: '', at: 3 }, said(4, '**Green since 9:40.** Nothing else ran.')];
  assert.match(answerIn({ entries, turnEndedAt: 5 }), /^Green since 9:40\./);
  assert.equal(answerIn({ entries, turnEndedAt: null }), null);
  // An answer from before what you just asked isn't this one's.
  assert.equal(answerIn({ entries: [...entries, you(6, 'and the tests?')], turnEndedAt: 5 }), null);
  assert.equal(answerIn(null), null);
  // Stopped on the way: "Let me look." was no answer.
  assert.equal(answerIn({ entries: entries.slice(0, 3), turnEndedAt: 5 }), null);
  // Another thread asked, not you.
  assert.equal(answerIn({ entries: [you(1, '[question from session "Fix login"] which port?'), said(2, '5173.')], turnEndedAt: 5 }), null);
  // A card's heading isn't the line.
  assert.match(answerIn({ entries: [you(1, 'what next?'), said(2, '**Needs you**\n1. Ship today?  A Today · B Monday')], turnEndedAt: 5 }), /^Ship today|^1\. Ship today/);
});

test('the pet hears what Quick entry asked while it is on, and only then', () => {
  const asked = { agentId: 'a', text: 'q', at: 1, after: 0 };
  const got = [];
  assert.equal(petListens(), false);
  tellPet(asked);
  const off = petHears((a) => got.push(a));
  tellPet(asked);
  off();
  tellPet(asked);
  assert.deepEqual([got.length, petListens()], [1, false]);
});

test('an answer you have not seen stays on the pet when you ask the next thing from Quick entry', () => {
  const land = (list, at, answer) => tuck(list.map((x) => (x.at === at ? { ...x, answer, answeredAt: at + 5 } : x)), 'a', at + 5);
  const ask = (text, at) => ({ agentId: 'a', text, at, after: at });
  let list = land(heard([], ask('one', 1000)), 1000, 'Plain one.');
  list = land(heard(list, ask('two', 2000)), 2000, 'Plain two.');
  assert.deepEqual(list.map((x) => [x.text, x.answer, !!x.past]), [['one', 'Plain one.', false], ['two', 'Plain two.', false]]);
  // One you've seen makes way, as it does for the box's own.
  list = land(heard(list.map((x) => ({ ...x, seen: true })), ask('three', 3000)), 3000, 'Plain three.');
  assert.deepEqual(list.map((x) => x.text), ['three']);
});
