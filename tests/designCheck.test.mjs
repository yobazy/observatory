import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTurn, difference } from "../src/nebula/designCheck.ts";

test("automatic comparison needs this exact turn to finish", () => {
  const brief = "Design #1234\n  A " + "😀".repeat(250);
  const turn = { brief, previous: 20 };
  const text = "Design #1234 A " + "😀".repeat(184) + "…";
  const agent = {status:"finished", status_changed_at:60, recent_prompts:[{text, submitted_at:40}]};
  assert.equal(checkTurn(turn, agent, brief), "Waiting in queue");
  assert.notEqual(checkTurn(turn, agent, "Another request"), "ready");
  assert.notEqual(checkTurn(turn, {...agent, status:"running"}), "ready");
  assert.notEqual(checkTurn(turn, {...agent, status_changed_at:30}), "ready");
  assert.notEqual(checkTurn({...turn, previous:40}, agent), "ready");
  assert.notEqual(checkTurn({...turn, brief:"Second draft"}, agent), "ready");
  assert.equal(checkTurn(turn, agent), "ready");
});

test("difference counts a pixel once across channels", () => {
  const actual = Uint8ClampedArray.from([1,2,3,255, 0,0,0,255]);
  const expected = Uint8ClampedArray.from([1,2,3,255, 1,1,1,255]);
  assert.equal(difference(actual, actual.slice()), 0);
  assert.equal(difference(expected, actual), 1);
  assert.deepEqual([...actual.slice(-4)], [249,46,119,255]);
});
