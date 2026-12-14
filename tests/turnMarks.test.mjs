import test from 'node:test';
import assert from 'node:assert/strict';
import { turnMarks } from '../src/nebula/turnMarks.ts';

const step = (tool, target, ok = true) => ({ tool, target, note: null, ok, at: 0 });
const turn = (steps, more = {}) => ({ number: 1, prompt: 'p', started: 0, last: 60, steps, dropped: 0, said: null, interrupted: false, ...more });
const said = (marks) => marks.map((m) => m.label);

test('a turn reads as marks: failures first, then tests, git, edits and commands', () => {
  const marks = turnMarks(turn([
    step('Edit', '/repo/src/a.ts'),
    step('Edit', '/repo/src/b.ts'),
    step('Bash', 'npm test', true),
    step('Bash', 'npm run build', false),
    step('Bash', 'git commit -am x'),
    step('Bash', 'git push'),
    step('Bash', 'ls'),
    step('Bash', 'curl x', false),
  ]), '/repo');
  assert.deepEqual(said(marks), ['Build failed', 'Tests passed', 'Pushed', 'Edited 2 files', 'Ran 2 commands, 1 failed']);
  assert.deepEqual(marks[4], { kind: 'commands', n: 2, failed: 1, label: 'Ran 2 commands, 1 failed' });
});

test('only the furthest git step shows, and a failed push is not one', () => {
  assert.deepEqual(said(turnMarks(turn([step('Bash', 'git commit -m x'), step('Bash', 'git push', false)]), '/r')), ['Committed']);
  assert.deepEqual(said(turnMarks(turn([step('Bash', 'git push'), step('Bash', 'gh pr merge 12')]), '/r')), ['Merged a PR']);
});

test('commands that all worked go unsaid', () => {
  assert.deepEqual(turnMarks(turn([step('Bash', 'ls'), step('Bash', 'rg x')]), '/r'), []);
});

test('a passing build or lint goes unsaid; tests still running say so', () => {
  const marks = turnMarks(turn([step('Bash', 'npm run build'), step('Bash', 'npm run lint'), step('Bash', 'npm test', null)]), '/r');
  assert.deepEqual(marks, [{ kind: 'check', check: 'tests', tone: null, label: 'Running tests' }]);
});

test('a question waiting on you and a turn you stopped are marked', () => {
  const marks = turnMarks(turn([step('AskUserQuestion', 'Which one?', null)], { interrupted: true }), '/r');
  assert.deepEqual(said(marks), ['Asking you something', 'Stopped by you']);
});

test('a turn that only read files has no marks', () => {
  assert.deepEqual(turnMarks(turn([step('Read', '/r/a.ts')]), '/r'), []);
});
