import test from 'node:test';
import assert from 'node:assert/strict';
import { CardOffers } from '../src/nebula/cardOffers.ts';

test("a thread's limit card holds back only that thread's offer under the band, in a split too", () => {
  const offers = new CardOffers();
  const other = offers.hold('b');
  assert.equal(offers.has('a'), false, "another thread's card leaves this one's offer alone");
  assert.equal(offers.has('b'), true);
  const one = offers.hold('a');
  const two = offers.hold('a');
  one();
  one();
  assert.equal(offers.has('a'), true, 'while a second Read view of it still shows its card');
  two();
  assert.equal(offers.has('a'), false);
  other();
  assert.equal(offers.has('b'), false);
});

test('a change tells whoever listens', () => {
  const offers = new CardOffers();
  let heard = 0;
  const stop = offers.subscribe(() => heard++);
  offers.hold('a')();
  stop();
  offers.hold('a');
  assert.equal(heard, 2);
});
