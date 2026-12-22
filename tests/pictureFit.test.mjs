import assert from "node:assert/strict";
import test from "node:test";
import { fitPicture } from "../src/nebula/pictureFit.ts";

// A 1000px pane with a 620px column in the middle of it, 700px of it in view.
const column = { left: 490, width: 620 };
const pane = { left: 300, width: 1000, height: 700 };

test("a wide picture reaches past its column to the pane's room, centred", () => {
  assert.deepEqual(fitPicture({ width: 2880, height: 1440 }, column, pane, true), { width: 912, left: -146, height: 464 });
});

test("a tall picture keeps the column's width and fits over the reply box", () => {
  assert.deepEqual(fitPicture({ width: 1170, height: 2532 }, column, pane, true), { width: 620, left: 0, height: 620 });
});

test("a picture is never drawn bigger than it is", () => {
  assert.deepEqual(fitPicture({ width: 300, height: 100 }, column, pane, true), { width: 620, left: 0, height: 200 });
});

test("a column off to one side keeps the frame inside the pane", () => {
  const fit = fitPicture({ width: 2880, height: 1440 }, { left: 330, width: 300 }, pane, true);
  assert.equal(330 + fit.left, 344);
  assert.equal(fit.width, 912);
});

test("outside the thread's own pane it stays in its column", () => {
  assert.deepEqual(fitPicture({ width: 2880, height: 1440 }, column, pane, false), { width: 620, left: 0, height: 318 });
});
