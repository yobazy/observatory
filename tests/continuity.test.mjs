import test from "node:test";
import assert from "node:assert/strict";
import { priority, recap, repeats } from "../src/nebula/continuity.ts";

test("waiting and unread outrank active and quiet work, running threads never resurface", () => {
  const week = 7 * 86400000;
  const rank = (status, active = false, unseen = false, age = week) =>
    priority({ status, unseen, status_changed_at: 10 }, active, 10 + age);
  assert.deepEqual([rank("needs_feedback"), rank("finished", false, true), rank("finished", true),
    rank("finished"), rank("finished", false, false, week - 1), rank("running", true), rank("disconnected")],
    [0, 1, 2, 3, 4, 5, 6]);
});

test("history preserves the original goal and an earlier decision across turns", () => {
  const entries = ["Build it", "We chose blue", "Check it", "Passed"].map((text, i) =>
    ({ text, kind: i % 2 ? "claude" : "you", steps: [] }));
  assert.deepEqual(Object.fromEntries(recap(entries, [], "")), {
    Goal: "Build it", Decision: "We chose blue", "Latest request": "Check it", "Last reply": "Passed",
  });
  assert.deepEqual(recap([], ["Fallback"], ""), [["Goal", "Fallback"]]);
  assert.equal(repeats(["My idea", "my  IDEA ", "Other"]), 1);
});
