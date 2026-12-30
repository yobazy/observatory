import assert from "node:assert/strict";
import { test } from "node:test";
import { nowDoing } from "../src/nebula/nowDoing.ts";

const running = { status: "running", status_changed_at: 1000 };
const step = (tool, target, ok) => ({ tool, target, ok });
const steps = (...s) => ({ entries: [{ n: 4, kind: "steps", text: "", at: 2, steps: s }] });

test("a working thread says the step it's on, and that it's thinking once that step is done", () => {
  assert.equal(nowDoing(running, steps(step("Read", "/r/a.ts", true), step("Edit", "/r/src/sync.ts", null))), "Editing sync.ts");
  assert.equal(nowDoing(running, steps(step("Bash", "cd /r && npm test\necho done", null))), "Running npm test");
  assert.equal(nowDoing(running, steps(step("Bash", "npm test", true))), "Thinking");
  assert.equal(nowDoing(running, { entries: [{ n: 0, kind: "you", text: "fix it", at: 1, steps: [] }] }), "Thinking");
});

test("a turn that's over with subagents out says so, but the turn before's end doesn't count", () => {
  const log = { entries: [{ n: 5, kind: "claude", text: "Sent two off.", at: 2, steps: [] }] };
  assert.equal(nowDoing(running, { ...log, turnEndedAt: 2000 }), "Waiting on subagents");
  assert.equal(nowDoing(running, { ...log, turnEndedAt: 500 }), "Thinking");
});

test("no log to go by says nothing", () => {
  assert.equal(nowDoing(running, null), null);
  assert.equal(nowDoing(running, { entries: [] }), null);
});
