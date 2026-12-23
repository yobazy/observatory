import test from 'node:test';
import assert from 'node:assert/strict';
import { answerIn } from '../src/nebula/answerBanner.ts';
import { petHears, petListens, tellPet } from '../src/nebula/petHeard.ts';

const you = (n, text) => ({ n, kind: 'you', text, at: n });
const said = (n, text) => ({ n, kind: 'claude', text, at: n });

test("the assistant's banner has its answer, once its turn is over", () => {
  const entries = [you(1, 'is the build green?'), said(2, 'Let me look.'), { n: 3, kind: 'tools', text: '', at: 3 }, said(4, '**Green since 9:40.** Nothing else ran.')];
  assert.match(answerIn({ entries, turnEndedAt: 5 }), /^Green since 9:40\./);
  assert.equal(answerIn({ entries, turnEndedAt: null }), null);
  // An answer from before what you just asked isn't this one's.
  assert.equal(answerIn({ entries: [...entries, you(6, 'and the tests?')], turnEndedAt: 5 }), null);
  assert.equal(answerIn(null), null);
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
