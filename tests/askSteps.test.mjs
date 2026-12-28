// Which question of a card Decisions shows, and which comes next (src/nebula/askSteps.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { answerable, besidePlace, firstPlace, nextPlace, placeHolds } from "../src/nebula/askSteps.ts";

const ask = (n, more = {}) => ({ n, text: `Question ${n}?`, options: [{ letter: "A", label: "Yes" }], ...more });
const three = [ask(1), ask(2), ask(3)];

test("a card opens on its first question without an answer", () => {
  assert.equal(firstPlace(three, {}), 1);
  assert.equal(firstPlace(three, { 1: "A" }), 2);
  assert.equal(firstPlace(three, { 1: "A", 2: " " }), 2);
});

test("a card answered whole opens on the look over its answers", () => {
  assert.equal(firstPlace(three, { 1: "A", 2: "A", 3: "A" }), "review");
});

test("one question never has a look over it", () => {
  assert.equal(firstPlace([ask(4)], { 4: "A" }), 4);
  assert.equal(nextPlace([ask(4)], { 4: "A" }, 4), 4);
  assert.equal(besidePlace([ask(4)], 4, 1), null);
});

test("an answer goes on to the next question without one, past those answered", () => {
  assert.equal(nextPlace(three, { 1: "A" }, 1), 2);
  assert.equal(nextPlace(three, { 1: "A", 2: "A" }, 1), 3);
});

test("the last answer comes back to one skipped before it, and then the look over them", () => {
  assert.equal(nextPlace(three, { 2: "A", 3: "A" }, 3), 1);
  assert.equal(nextPlace(three, { 1: "A", 2: "A", 3: "A" }, 2), "review");
});

test("skipping goes forward only, and ends at the look over them", () => {
  assert.equal(nextPlace(three, {}, 1), 2);
  assert.equal(nextPlace(three, { 2: "A" }, 1), 3);
  assert.equal(nextPlace(three, {}, 3), "review");
});

test("the arrows step through every question to the look over them, and stop at both ends", () => {
  assert.equal(besidePlace(three, 1, -1), null);
  assert.equal(besidePlace(three, 1, 1), 2);
  assert.equal(besidePlace(three, 3, 1), "review");
  assert.equal(besidePlace(three, "review", -1), 3);
  assert.equal(besidePlace(three, "review", 1), null);
});

test("something to do, or a question asked again later, isn't one to answer", () => {
  const asks = [ask(1, { superseded: true }), ask(2), ask(3, { options: [] }), ask(4, { options: [], own: true })];
  assert.deepEqual(answerable({ asks }).map((a) => a.n), [2, 4]);
});

test("where a card opens is always a place on it, with nothing to pick too", () => {
  for (const asks of [[], [ask(4)], three]) {
    assert.equal(placeHolds(asks, firstPlace(asks, {})), true);
    assert.equal(placeHolds(asks, firstPlace(asks, { 1: "A", 2: "A", 3: "A", 4: "A" })), true);
  }
});

test("a place goes when its question does, and the look over them when one question is left", () => {
  assert.equal(placeHolds(three, 5), false);
  assert.equal(placeHolds([], 1), false);
  assert.equal(placeHolds([ask(4)], "review"), false);
});
