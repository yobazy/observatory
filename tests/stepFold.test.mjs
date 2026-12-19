import test from 'node:test';
import assert from 'node:assert/strict';
import { earlierLine, earlierSteps, runLines } from '../src/nebula/stepFold.ts';

let n = 0;
const e = (kind, steps = [], text = '') => ({ n: n++, kind, text, at: 1000 + n, steps });
const s = (tool, target = '', ok = true) => ({ tool, target, ok });

/** A turn under way with five runs of steps, and a word between two of them. */
function fiveRuns() {
  n = 0;
  return [
    e('you', [], 'earlier'),
    e('steps', [s('Read', '/r/old.ts')]),
    e('claude', [], 'Done before.'),
    e('you', [], 'fix the cart'),
    e('claude', [], 'Looking first.'),
    e('steps', [s('Read', '/r/a.ts'), s('Read', '/r/b.ts')]),
    e('steps', [s('Grep', 'total')]),
    e('claude', [], 'Running the checks.'),
    e('steps', [s('Bash', 'npm test'), s('Bash', 'npm run lint', false)]),
    e('steps', [s('Edit', '/r/cart.ts')]),
    e('steps', [s('Bash', 'npm test', null)]),
  ];
}

test('a turn with 5 step runs folds the first 4 behind one line and keeps the 5th open', () => {
  const plan = earlierSteps(fiveRuns(), true);
  assert.deepEqual(plan, { prompt: 3, hidden: [5, 6, 7, 8, 9], at: 10, steps: 6 });
  assert.equal(earlierLine(plan.steps), '6 earlier steps');
  assert.equal(earlierLine(1), '1 earlier step');
});

test('the work before the first run, and the latest run, stay in view', () => {
  const plan = earlierSteps(fiveRuns(), true);
  assert.equal(plan.hidden.includes(4), false, 'what it said before any step');
  assert.equal(plan.hidden.includes(10), false, 'the run under way');
  assert.equal(plan.hidden.includes(1), false, 'an earlier turn is not this fold');
});

test('fewer than 3 step runs fold nothing, and 3 fold the first 2', () => {
  n = 0;
  const two = [e('you', [], 'go'), e('steps', [s('Read', '/r/a.ts')]), e('claude', [], 'And now.'), e('steps', [s('Bash', 'ls')])];
  assert.equal(earlierSteps(two, true), null);
  const three = [...two, e('steps', [s('Bash', 'pwd')])];
  assert.deepEqual(earlierSteps(three, true), { prompt: 0, hidden: [1, 2, 3], at: 4, steps: 2 });
});

test("a finished turn is left to Worked for's fold", () => {
  assert.equal(earlierSteps(fiveRuns(), false), null);
});

test('a reply after the latest run stays in view under it', () => {
  const entries = [...fiveRuns(), e('claude', [], 'Nearly there.')];
  assert.deepEqual(earlierSteps(entries, true), { prompt: 3, hidden: [5, 6, 7, 8, 9], at: 10, steps: 6 });
});

test('a failed tool call reads as one warning line', () => {
  assert.deepEqual(runLines([s('Bash', 'npm test', false)], false), { say: null, warn: { count: 'Failed', what: 'npm test' } });
});

test('a run with a failed call says what worked, and one warning line for what failed', () => {
  assert.deepEqual(runLines([s('Read', '/r/a.ts'), s('Bash', 'cd /r && npm run lint', false), s('Bash', 'npm test')], false), {
    say: 'Read 1 file, ran npm test',
    warn: { count: 'Failed', what: 'npm run lint' },
  });
  assert.deepEqual(runLines([s('Bash', 'npm test', false), s('mcp__github__get_issue', '', false)], false), {
    say: null,
    warn: { count: '2 failed', what: 'npm test, used github / get_issue' },
  });
});

test('a failed read or edit names its file in the warning', () => {
  assert.equal(runLines([s('Read', '/r/gone.ts', false)], false).warn.what, 'read gone.ts');
  assert.equal(runLines([s('Edit', '/r/cart.ts', false)], false).warn.what, 'edited cart.ts');
});

test('a long failed command is named by its first part, and past two failures the rest are counted', () => {
  const pr = s('Bash', 'cd /r && gh pr view 436 --json state,title; git fetch -q', false);
  const py = s('Bash', "python3 - <<'E'\nimport json\nE", false);
  assert.equal(runLines([pr, py], false).warn.what, 'gh pr view 436, python3');
  assert.deepEqual(runLines([pr, py, s('Bash', 'npm test', false), s('Bash', 'ls', false)], false).warn, {
    count: '4 failed',
    what: 'gh pr view 436, python3, 2 more',
  });
  assert.equal(runLines([s('Bash', `cat ${'a'.repeat(60)}`, false)], false).warn.what, `cat ${'a'.repeat(35)}…`);
});

test('a command fed a heredoc is named without it', () => {
  assert.equal(runLines([s('Bash', "python3 - <<'E'\nprint(1)\nE")], false).say, 'Ran python3');
  assert.equal(runLines([s('Bash', 'cat > notes.md <<EOF\nhi\nEOF', null)], true).say, 'Running cat > notes.md');
});

test('where a command ran is left out, after && or ;', () => {
  assert.equal(runLines([s('Bash', 'cd /data/repos/app; npm test', false)], false).warn.what, 'npm test');
});

test('a call Stop cut short is not a failure', () => {
  assert.deepEqual(runLines([{ ...s('Bash', 'npm run e2e', false), interrupted: true }], false), { say: 'Ran npm run e2e', warn: null });
});

test('a run that worked reads as its sentence, live or settled', () => {
  assert.deepEqual(runLines([s('Read', '/r/a.ts'), s('Read', '/r/b.ts'), s('Bash', 'ls')], false), { say: 'Read 2 files, ran ls', warn: null });
  assert.deepEqual(runLines([s('Bash', 'npm test', null)], true), { say: 'Running npm test', warn: null });
});
