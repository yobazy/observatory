// Whose card a key in Decisions is for, while cards come and go under it:
// each test plays presses and list changes at the times they happened.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenCard, TypingGuard, PAUSE_MS, SETTLE_MS, dropTypedOn, strayKey } from '../src/nebula/decisionStep.ts';

/** An open card at `keys[0]`, up long enough to answer. */
function settled(keys) {
  const card = new OpenCard();
  card.in(keys, 0);
  return card;
}
const T = 60_000;

test('a card that has been up a while takes a key', () => {
  const card = settled(['a:p1', 'b:p1']);
  assert.equal(card.takes(T), false);
});

test('pressing 1 twice answers only the first thread, however slow the second press', () => {
  // Reproduced on main at 0.5, 0.6, 0.8 and 1 s: the next card is up 0.4 s after the answer.
  for (const gap of [410, 500, 600, 800, 1000, 1300]) {
    const card = settled(['a:p1', 'b:p1']);
    assert.equal(card.takes(T), false);
    assert.equal(card.in(['b:p1'], T + 400).key, 'b:p1');
    assert.equal(card.takes(T + gap), true, `second press ${gap} ms later`);
  }
});

test('a fresh press once the next card has been up a moment answers it', () => {
  const card = settled(['a:p1', 'b:p1']);
  card.in(['b:p1'], T);
  assert.equal(card.takes(T + SETTLE_MS), false);
});

test('pressing on and on never gets through: the next card waits for a pause', () => {
  const card = settled(['a:p1', 'b:p1']);
  card.in(['b:p1'], T);
  for (let ms = 100; ms < 6_000; ms += 400) assert.equal(card.takes(T + ms), true, `at ${ms} ms`);
  assert.equal(card.takes(T + 6_000 + SETTLE_MS), false);
});

test('a prompt that sorts above the open card does not take its place', () => {
  const card = settled(['a:p1', 'b:4']);
  assert.equal(card.in(['new:p2', 'a:p1', 'b:4'], T).key, 'a:p1');
  assert.equal(card.takes(T + 1), false);
});

test('the open card leaving on its own makes the next one wait too', () => {
  const card = settled(['a:p1', 'b:p1']);
  card.goTo('b:p1');
  assert.equal(card.in(['a:p1', 'b:p1'], T).key, 'b:p1');
  assert.equal(card.in(['a:p1'], T).key, 'a:p1');
  assert.equal(card.takes(T + 300), true);
});

test('a card arriving in an empty list waits, after the last one was answered', () => {
  const card = settled(['a:p1']);
  assert.equal(card.in([], T).key, null);
  assert.equal(card.in(['b:p2'], T + 600).key, 'b:p2');
  assert.equal(card.takes(T + 700), true);
});

test("a thread's next prompt keeps its place, and waits for a fresh press", () => {
  const card = settled(['a:p1', 'b:p1', 'c:p1']);
  card.goTo('b:p1');
  card.in(['a:p1', 'b:p1', 'c:p1'], T);
  assert.equal(card.in(['b:p9', 'a:p1', 'c:p1'], T).key, 'b:p9');
  assert.equal(card.takes(T + 300), true);
});

test('going to a card yourself lets you answer it at once', () => {
  const card = settled(['a:p1', 'b:p1', 'c:p1']);
  card.in(['b:p1', 'c:p1'], T);
  card.goTo('c:p1');
  assert.equal(card.in(['b:p1', 'c:p1'], T + 100).key, 'c:p1');
  assert.equal(card.takes(T + 200), false);
});

test("stepping with the card's own button waits: a second Enter lands on the page", () => {
  const card = settled(['a:3', 'b:4']);
  card.goTo('b:4', T);
  card.in(['a:3', 'b:4'], T);
  assert.equal(card.takes(T + 200), true);
});

test('putting one off twice in a row puts off only that one', () => {
  const card = settled(['a:p1', 'b:p1', 'c:p1']);
  card.letGo();
  assert.equal(card.in(['b:p1', 'c:p1', 'a:p1'], T).key, 'b:p1');
  assert.equal(card.takes(T + 250), true);
});

test('a second question on the same card waits for a fresh press', () => {
  const card = settled(['a:p1']);
  card.asks('Run npm test?', 0);
  assert.equal(card.takes(T), false);
  card.asks('Run rm -rf dist?', T + 900);
  assert.equal(card.takes(T + 1000), true);
  // Read again, the same question is no news.
  card.asks('Run rm -rf dist?', T + 5_000);
  assert.equal(card.takes(T + 5_001), false);
});

test('a card that came up by itself waits again once its question can be read', () => {
  const card = settled(['a:p1', 'b:p1']);
  card.in(['b:p1'], T);
  card.asks('Drop the database?', T + 2_000);
  assert.equal(card.takes(T + 2_100), true);
});

test('typing on after a reply is sent never reaches the next card', () => {
  const typing = new TypingGuard();
  // The box goes with its card; "also look" goes on, a letter each 200 ms.
  typing.lost(T);
  for (let i = 0; i < 30; i++) assert.equal(typing.takes(T + 200 + i * 200), true, `letter ${i}`);
  // Even with a breath between words.
  assert.equal(typing.takes(T + 6_000 + PAUSE_MS - 1), true);
  assert.equal(typing.takes(T + 6_000 + 2 * PAUSE_MS + 1), false);
});

test('leaving the box yourself gives the keys back at once', () => {
  const typing = new TypingGuard();
  assert.equal(typing.takes(T), false);
  typing.lost(T);
  typing.left();
  assert.equal(typing.takes(T + 1), false);
});

test('a character no card uses is typing: what follows it is not keys', () => {
  for (const k of [' ', 'w', 'S', ',', '?', 'é']) assert.equal(strayKey(k), true, k);
  // Ones a card may use, though not this one, and keys that type nothing.
  for (const k of ['1', '9', 'j', 'k', 'l', 'o', 'e', 'r', 'Enter', 'Shift', 'ArrowDown']) assert.equal(strayKey(k), false, k);
});

test('typing on after `o` opens a thread never reaches its terminal, until a pause or a click', () => {
  const page = new EventTarget();
  let now = T;
  let lost = 0;
  const got = [];
  const press = (key, o = {}) => page.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, metaKey: false, repeat: false, ...o }));
  dropTypedOn(page, () => lost++, () => now);
  // The terminal, listening after.
  page.addEventListener('keydown', (e) => got.push(e.key));
  // "ok 1", slowly, then Enter.
  for (const k of ['k', ' ', '1', 'Enter']) {
    now += PAUSE_MS - 100;
    press(k);
  }
  assert.deepEqual([got, lost], [[], 1]);
  press('b', { metaKey: true });
  assert.deepEqual(got, ['b']);
  now += PAUSE_MS + 1;
  press('y');
  press('e');
  assert.deepEqual(got, ['b', 'y', 'e']);

  dropTypedOn(page, () => {}, () => now);
  page.dispatchEvent(new Event('pointerdown'));
  press('s');
  assert.equal(got.at(-1), 's');
});
