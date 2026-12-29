import { test } from "node:test";
import assert from "node:assert/strict";
import { reference, report } from "../scripts/fluid-replay/measure.mjs";

test("the JS baseline explores 15 distinct orders and ignores late results", () => {
  const paths = reference();
  const keys = paths.map(steps => steps.map(s => (s.start ? "+" : "-") + s.revision).join(""));
  assert.equal(paths.length, 15);
  assert.equal(new Set(keys).size, 15);
  const steps = paths[keys.indexOf("+1-1+2+3-3-2")];
  assert.deepEqual(steps.map(s => s.visible), [0, 1, 1, 1, 3, 3]);
});

test("failed replays count but don't skew the paired timings", () => {
  const run = (bloodMs, jsMs) => ({passed:true, bloodMs, jsMs, browserMs:4500, bloodTestMs:100, elapsedMs:4700});
  const failed = {passed:false};
  assert.equal(report([failed]), "0/1 replays passed");
  const summary = report([run(40, 2), failed, run(20, 4)]);
  assert.match(summary, /2\/3 replays passed/);
  assert.match(summary, /27\.00 ms added/);
  assert.match(report([run(1, 5)]), /4\.00 ms saved/);
  assert.match(report([run(1, 8), run(4, 1), run(6, 7)]), /1\.00 ms saved/);
});
