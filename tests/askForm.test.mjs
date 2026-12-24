// Claude Code 2.1.358's question form, as its terminal draws it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import xterm from '@xterm/xterm';
import { stepLine } from '../src/nebula/askForm.ts';
import { findQuestion, looksLikePicker } from '../src/nebula/question.ts';
import { replayScreen } from '../src/nebula/replay.ts';
import { CUT } from '../src/nebula/tallPrompt.ts';

const rule = '─'.repeat(60);
const toggle = '  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel';
const select = '  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel';

const lone = [
  '● Before I start, one thing.',
  '',
  rule,
  '  Ask · Colour',
  '',
  '  Which colour would you like?',
  '  ❯ 1. Red',
  '       A bold, warm colour that stands out and',
  '       signals energy.',
  '    2. Blue',
  '       A calm, cool colour.',
  '    3. Type something else',
  '',
  '  ↑/↓ to navigate · enter to select · esc to cancel',
];
/** A form with boxes: `rows` the mark's place, 0 to 2, or 3 for Next. */
const boxes = (mark, header = '  Ask  Runway ✔  ▸Extras   Submit', onward = 'Next', foot = toggle) => {
  const m = (n) => (n === mark ? '❯' : ' ');
  return [
    rule,
    header,
    '',
    '  Which toppings?',
    `  ${m(0)} 1. [✔] Mushrooms`,
    '           Sliced over the cheese.',
    `  ${m(1)} 2. [ ] Pepperoni`,
    '           Thin, crisp slices.',
    `  ${m(2)} 3. [ ] Type something else`,
    `  ${m(3)}    ${onward}`,
    '',
    foot,
  ];
};

test('a real form reads as its question, notes and steps, the current one told by its colours', async () => {
  const bytes = readFileSync(new URL('./fixtures/claude-ask-form-112x40.bin', import.meta.url));
  const q = findQuestion(await replayScreen((o) => new xterm.Terminal(o), bytes, { cols: 112, rows: 40 }));
  assert.match(q.prompt, /toppings.*\?$/);
  assert.equal(q.detail, undefined);
  assert.deepEqual(q.steps, [
    { label: 'Runway', answered: true, now: false },
    { label: 'Extras', answered: false, now: true },
    { label: 'Finish', answered: false, now: false },
    { label: 'Submit', answered: false, now: false },
  ]);
  assert.equal(stepLine(q.steps), 'Question 2 of 3');
  assert.deepEqual(q.choices.map((c) => c.key), ['1', '2', '3', '4', 'next']);
  assert.ok(q.choices.slice(0, 3).every((c) => c.note && c.checked === false && !c.label.includes(c.note)));
});

test('a lone question ends once a choice is picked, and has no steps', () => {
  const q = findQuestion(lone);
  assert.equal(q.prompt, 'Which colour would you like?');
  assert.equal(q.steps, undefined);
  assert.equal(q.detail, undefined);
  assert.deepEqual(q.choices, [
    { key: '1', label: 'Red', selected: true, note: 'A bold, warm colour that stands out and signals energy.' },
    { key: '2', label: 'Blue', selected: false, note: 'A calm, cool colour.' },
    { key: '3', label: 'Type something else', selected: false, stays: true, typed: true },
  ]);
});

test('boxes are ticked by number, and Next goes on by Tab', () => {
  const q = findQuestion(boxes(0));
  assert.deepEqual(q.choices.map((c) => [c.label, c.checked, c.keys, c.stays]), [
    ['Mushrooms', true, undefined, true],
    ['Pepperoni', false, undefined, true],
    ['Type something else', false, undefined, true],
    ['Next', undefined, ['\t'], true],
  ]);
});

test('with the mark on Next, where numbers and Tab do nothing, choices go by arrow keys', () => {
  const up = '\x1b[A';
  assert.deepEqual(findQuestion(boxes(3)).choices.map((c) => [c.selected, c.keys]), [
    [false, [up, up, up, ' ']],
    [false, [up, up, ' ']],
    [false, [up]],
    [true, ['\r']],
  ]);
});

test("a lone question's Submit is reached by Tab, then Enter, and ends it", () => {
  const foot = '  ↑/↓ to navigate · space to toggle · esc to cancel';
  const submit = (mark) => findQuestion(boxes(mark, '  Ask · Extras', 'Submit', foot)).choices.at(-1);
  assert.deepEqual(submit(0), { key: 'next', label: 'Submit', selected: false, keys: ['\t', '\r'] });
  assert.deepEqual(submit(3), { key: 'next', label: 'Submit', selected: true, keys: ['\r'] });
});

test('on your own answer, where numbers are typed, there are no buttons', () => {
  assert.equal(findQuestion(boxes(2)), null);
  assert.equal(looksLikePicker(boxes(2)), true);
  const typed = lone.map((l) => l.replace('❯ 1.', '  1.').replace('    3. Type something else', '  ❯ 3. teal'));
  assert.equal(findQuestion(typed), null);
});

test('the last page shows the answers and sends them', () => {
  const q = findQuestion([
    rule,
    '  Ask  Runway ✔   Extras   ▸Submit',
    '',
    '  Runway:  Under 3 months',
    '  Extras:  Not answered',
    '',
    '  ❯ 1. Submit answers',
    '    2. Cancel',
    '',
    select,
  ]);
  assert.equal(q.prompt, 'Send these answers?');
  assert.deepEqual(q.detail, ['Runway: Under 3 months', 'Extras: Not answered']);
  assert.equal(stepLine(q.steps), 'Check your answers');
  assert.deepEqual(q.choices.map((c) => [c.key, c.label, c.stays]), [['1', 'Submit answers', undefined], ['2', 'Cancel', undefined]]);
});

test('a narrow terminal wraps the names, a long question has a bar, and the hints are cut short', () => {
  const q = findQuestion([
    rule,
    '  Ask ▸Deployment   Trade-offs',
    '   Two years   Submit',
    '',
    '  │ Which targets should this',
    '  │ project support first?',
    '  │',
    '  │ Pick 1. or 2. to start.',
    '  ❯ 1. Web app',
    '       Has 2. in its note.',
    '    2. Desktop app',
    '    3. Type something else',
    '',
    '  enter to select · esc to cancel',
  ]);
  assert.equal(q.prompt, 'Which targets should this project support first? Pick 1. or 2. to start.');
  assert.deepEqual(q.steps.map((s) => s.label), ['Deployment', 'Trade-offs', 'Two years', 'Submit']);
  assert.equal(stepLine(q.steps), 'Question 1 of 3');
  assert.deepEqual(q.choices.map((c) => c.label), ['Web app', 'Desktop app', 'Type something else']);
});

test('with its header off the screen it is still read, and says its top is cut', () => {
  const q = findQuestion([
    '  Which runway should we plan for?',
    '  ❯ 1. Short',
    '       Keep it tight.',
    '    2. Long',
    '       Plan it all.',
    '    3. Type something else',
    ' ↑ 3 more lines',
    select,
  ]);
  assert.equal(q.prompt, 'Which runway should we plan for?');
  assert.deepEqual(q.detail, [CUT]);
  assert.deepEqual(q.choices.map((c) => [c.label, c.note, c.stays]), [
    ['Short', 'Keep it tight.', true],
    ['Long', 'Plan it all.', true],
    ['Type something else', undefined, true],
  ]);
});

test('a permission prompt and a finished form are not one', () => {
  const ask = [rule, ' Create file', ' hello.txt', '', ' Do you want to create hello.txt?', ' ❯ 1. Yes', '   2. No', '', ' tab to amend · esc to cancel'];
  const q = findQuestion(ask);
  assert.equal(q.prompt, 'Do you want to create hello.txt?');
  assert.equal(q.steps, undefined);
  assert.equal(findQuestion([...lone, '', '● Red it is.', '', rule, '❯ ', rule, '  ? for shortcuts']), null);
});

test("the folder trust prompt's lowercase hints still make it a question", () => {
  const q = findQuestion([
    rule,
    ' Trust this folder?',
    '',
    ' /Users/me/shop',
    '',
    ' Files here can run code without asking. Learn more',
    '',
    ' ❯ No, exit',
    '   Yes, I trust this folder',
    '',
    ' enter to confirm · esc to cancel',
  ]);
  assert.equal(q.prompt, 'Trust this folder?');
  assert.deepEqual(q.choices.map((c) => [c.label, c.keys]), [['No, exit', ['\r']], ['Yes, I trust this folder', ['\x1b[B', '\r']]]);
});
