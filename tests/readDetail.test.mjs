import test from 'node:test';
import assert from 'node:assert/strict';
import { readDetailOf, readOpens, stepFoldAt, withThreadDetail, workShown } from '../src/nebula/readDetail.ts';
import { turnWork } from '../src/nebula/readerTurns.ts';

let n = 0;
const e = (kind, steps = [], text = '') => ({ n: n++, kind, text, at: 1000 + n, steps });
const s = (tool, target = '', ok = true) => ({ tool, target, ok });

/** A finished turn that only read, then a turn under way with four runs of steps. */
function thread() {
  n = 0;
  return [
    e('you', [], 'look around'),
    e('steps', [s('Read', '/r/a.ts')]),
    e('claude', [], 'It reads fine.'),
    e('you', [], 'fix the cart'),
    e('steps', [s('Read', '/r/cart.ts')]),
    e('steps', [s('Grep', 'total')]),
    e('steps', [s('Bash', 'npm test')]),
    e('steps', [s('Bash', 'npm run lint', null)]),
  ];
}

/** What the row planner opens at a level, on `thread()` with its last turn live. */
function planAt(level) {
  const entries = thread();
  const opens = readOpens(level);
  const fold = stepFoldAt(entries, true, opens);
  const done = turnWork(entries, true).get(0);
  return {
    fold: fold && { hidden: fold.hidden, at: fold.at },
    workShows: workShown(done, null, opens),
    thought: opens.thought,
    steps: opens.steps,
    output: opens.output,
  };
}

test('Normal folds the earlier steps and the finished work, with thinking, steps and output closed', () => {
  assert.deepEqual(planAt('normal'), {
    fold: { hidden: [4, 5, 6], at: 7 },
    workShows: false,
    thought: false,
    steps: false,
    output: false,
  });
});

test('Thinking keeps the folds and opens what it thought', () => {
  assert.deepEqual(planAt('thinking'), {
    fold: { hidden: [4, 5, 6], at: 7 },
    workShows: false,
    thought: true,
    steps: false,
    output: false,
  });
});

test('Verbose folds nothing and opens every run of steps with its output', () => {
  assert.deepEqual(planAt('verbose'), {
    fold: null,
    workShows: true,
    thought: true,
    steps: true,
    output: true,
  });
});

test("a thread's own level wins over Settings', and an unknown one reads as Settings'", () => {
  assert.equal(readDetailOf({}, 'a1'), 'normal');
  assert.equal(readDetailOf({ readDetail: 'thinking' }, 'a1'), 'thinking');
  assert.equal(readDetailOf({ readDetail: 'thinking', threadReadDetail: { a1: 'verbose' } }, 'a1'), 'verbose');
  assert.equal(readDetailOf({ readDetail: 'thinking', threadReadDetail: { a1: 'verbose' } }, 'a2'), 'thinking');
  assert.equal(readDetailOf({ readDetail: 'loud', threadReadDetail: { a1: 'everything' } }, 'a1'), 'normal');
});

test("picking Settings' level for a thread drops its own, so it follows Settings again", () => {
  const set = withThreadDetail({ readDetail: 'thinking', look: 'dune' }, 'a1', 'verbose');
  assert.deepEqual(set, { readDetail: 'thinking', look: 'dune', threadReadDetail: { a1: 'verbose' } });
  const two = withThreadDetail(set, 'a2', 'normal');
  assert.deepEqual(two.threadReadDetail, { a1: 'verbose', a2: 'normal' });
  assert.deepEqual(withThreadDetail(two, 'a2', 'thinking').threadReadDetail, { a1: 'verbose' });
  assert.deepEqual(withThreadDetail(set, 'a1', 'thinking'), { readDetail: 'thinking', look: 'dune', threadReadDetail: undefined });
});
