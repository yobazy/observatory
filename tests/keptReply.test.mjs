// Words half written for one terminal question, and the thread's next one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DRAW_MS, NO_REPLY, SAME_MS, ShownQuestion, UNTOLD, onEnter, putBack, replyStale, typedOn } from '../src/nebula/keptReply.ts';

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

/** A thread long at "Label?", then asked again at T. */
const T = 1_000_000;
const askedAgain = () => {
  const q = new ShownQuestion();
  q.asks(T - 60_000, T - 1_000);
  q.saw(['Label?', '12:01'], T - 1_000);
  assert.equal(q.on, T - 60_000);
  q.asks(T, T);
  return q;
};

test("a screen read before the new question is drawn is still the old one's", () => {
  const q = askedAgain();
  q.saw(['Label?', '12:02'], T);
  assert.equal(q.on, T - 60_000);
  // Half drawn, or drawn, but this soon it can't be told which.
  q.saw(['Label?', 'Thinking'], T + 300);
  assert.equal(q.on, T - 60_000);
  assert.equal(q.pending, true);
  q.saw(['Drop the table?'], T + DRAW_MS);
  assert.equal(q.on, T);
  assert.equal(q.pending, false);
});

test("a screen that doesn't change is taken as it is in the end, and words are old if it changes after all", () => {
  const q = askedAgain();
  q.saw(['Label?', '12:02'], T + DRAW_MS);
  assert.equal(q.on, T - 60_000);
  assert.equal(q.saw(['Label?', '12:02'], T + SAME_MS), false);
  assert.equal(q.on, T);
  assert.equal(q.saw(['Label?', '12:03'], T + SAME_MS + 100), false);
  assert.equal(q.saw(['Drop the table?'], T + SAME_MS + 200), true);
  assert.equal(q.saw(['Drop the table? '], T + SAME_MS + 300), false);
});

test('a card opened on a thread that has waited a while is known at once', () => {
  const q = new ShownQuestion();
  q.asks(T - 60_000, T);
  q.saw(['Label?'], T);
  assert.equal(q.on, T - 60_000);
  // Not one that stopped just now.
  const now = new ShownQuestion();
  now.asks(T - 200, T);
  now.saw(['Label?'], T);
  assert.equal(now.on, null);
});
