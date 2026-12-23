// Words half written for one terminal question, and the thread's next one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_REPLY, UNTOLD, onEnter, putBack, replyStale, typedOn } from '../src/nebula/keptReply.ts';

const FIRST = 1_000;
const NEXT = 2_000;
const typed = typedOn(NO_REPLY, 'Yes, do that', FIRST);

test("words written for one question don't answer the next with one Enter", () => {
  assert.equal(onEnter(typed, FIRST, UNTOLD, 10_000), 'send');
  assert.equal(replyStale(typed, NEXT), true);
  assert.equal(onEnter(typed, NEXT, UNTOLD, 10_000), 'ask');
  // Told: the same press doubled isn't an answer, a later one is.
  const told = { at: 10_000, on: NEXT };
  assert.equal(onEnter(typed, NEXT, told, 10_200), 'wait');
  assert.equal(onEnter(typed, NEXT, told, 12_000), 'send');
  // Another question since is asked about again.
  assert.equal(onEnter(typed, 3_000, told, 12_000), 'ask');
});

test("words begun before the new question was drawn are the old one's, and being told so before it's drawn doesn't count", () => {
  // The thread asks again at NEXT; the screen on show is still FIRST's.
  const begun = typedOn(NO_REPLY, 'Yes, do that', FIRST);
  assert.equal(onEnter(begun, NEXT, UNTOLD, 10_000), 'ask');
  assert.equal(onEnter(begun, NEXT, { at: 10_000, on: FIRST }, 12_000), 'ask');
  assert.equal(onEnter(begun, NEXT, { at: 12_000, on: NEXT }, 14_000), 'send');
});

test('old words stay old when added to, until the box is emptied', () => {
  const more = typedOn(typed, 'Yes, do that now', NEXT);
  assert.equal(replyStale(more, NEXT), true);
  const fresh = typedOn(typedOn(more, '', NEXT), 'No', NEXT);
  assert.equal(replyStale(fresh, NEXT), false);
  assert.equal(onEnter(fresh, NEXT, UNTOLD, 10_000), 'send');
  assert.equal(onEnter(typedOn(more, '  ', NEXT), NEXT, UNTOLD, 10_000), null);
});

test('a menu that came and went makes them old even within one stop', () => {
  assert.equal(onEnter({ ...typed, on: null }, FIRST, UNTOLD, 10_000), 'ask');
});

test("a reply that couldn't go comes back ahead of what was typed since, still its own question's", () => {
  assert.deepEqual(putBack(typed, NO_REPLY), typed);
  assert.deepEqual(putBack(typed, typedOn(NO_REPLY, 'and this', NEXT)), { text: 'Yes, do that and this', on: FIRST });
});
