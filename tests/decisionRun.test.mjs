// The run of answers Decisions shows as its trail and its tally
// (decisionRun.ts), and the color a logo reads as (logoHue.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RUN_GAP_MS, runBy, runOf, runWords } from '../src/nebula/decisionRun.ts';
import { hueIn } from '../src/nebula/logoHue.ts';

const MIN = 60_000;
const now = 1_000 * MIN;
const at = (minutesAgo, id = 'a') => ({ id, name: id, question: 'q', said: 'A', at: now - minutesAgo * MIN });

test('a run is the answers with no long gap between them, oldest first', () => {
  const run = runOf([at(1), at(300), at(15), at(30)], now);
  assert.deepEqual(run.map((r) => (now - r.at) / MIN), [30, 15, 1]);
});

test('a run is over once the last answer is long ago', () => {
  assert.equal(runOf([at(RUN_GAP_MS / MIN + 1), at(RUN_GAP_MS / MIN + 2)], now).length, 0);
  assert.equal(runOf([], now).length, 0);
});

test('its words say how many, and how long when that is a minute or more', () => {
  assert.equal(runWords([]), '');
  assert.equal(runWords([at(1), at(1)]), 'You answered 2');
  assert.equal(runWords([at(2), at(1)]), 'You answered 2 in 1 minute');
  assert.equal(runWords([at(19), at(9), at(1)]), 'You answered 3 in 18 minutes');
});

test('answers are counted by where they went, most first, without threads that are gone', () => {
  const project = { a: 'shop', b: 'site', c: 'shop' };
  assert.deepEqual(runBy([at(4, 'b'), at(3, 'a'), at(2, 'gone'), at(1, 'c')], (r) => project[r.id]), [['shop', 2], ['site', 1]]);
});

const px = (...colors) => colors.flat();
test('a logo reads as its strongest color, and a grey one as none', () => {
  const violet = [124, 92, 255, 255];
  const white = [255, 255, 255, 255];
  assert.ok(Math.abs(hueIn(px(white, white, violet, violet, white)) - 252) <= 8);
  assert.equal(hueIn(px(white, [0, 0, 0, 255], [120, 120, 120, 255])), null);
  assert.equal(hueIn(px([255, 0, 0, 0])), null);
});
