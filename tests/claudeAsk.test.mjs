// Claude Code 2.1.358's question card, as its terminal drew it: the screens in
// fixtures/claude-ask were recorded from the real CLI, at 120 columns, 48
// (narrow) and 12 rows (short).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import xterm from '@xterm/xterm';
import { claudeAsk, stepLine } from '../src/nebula/claudeAsk.ts';
import { screenStart } from '../src/nebula/tallPrompt.ts';
import { replayScreen } from '../src/nebula/replay.ts';
import { askedYou } from '../src/nebula/approvals.ts';
import { findQuestion, looksLikePicker } from '../src/nebula/question.ts';
import { asksWhileWorking, stillAsks } from '../src/nebula/waitCheck.ts';

const screen = (name) => readFileSync(new URL(`./fixtures/claude-ask/${name}.txt`, import.meta.url), 'utf8').split('\n');
const [UP, DOWN] = ['\x1b[A', '\x1b[B'];
const labels = (q) => q.choices.map((c) => c.label);
const names = (q) => q.steps.map((s) => s.label);
const keys = (q) => q.choices.map((c) => c.keys ?? [c.key]);

test('a question among several has its notes apart, and each answer leads on', () => {
  const q = findQuestion(['● I have two questions.', '', ...screen('several')]);
  assert.equal(q.prompt, 'Which would you pick?');
  assert.equal(q.detail, undefined);
  assert.deepEqual(names(q), ['Two years', 'Trade-offs', 'Submit']);
  // Which one is on screen is only in its colours.
  assert.equal(stepLine(q.steps), '2 questions');
  assert.deepEqual(labels(q), ['Creative builder', 'Trusted expert', 'Type something else']);
  assert.match(q.choices[0].note, /^Known for making .* it swings\.$/);
  assert.ok(q.choices.every((c) => c.stays));
  assert.deepEqual(q.choices.map((c) => !!c.typed), [false, false, true]);
});

test('one question is over once answered', () => {
  const q = findQuestion(screen('one'));
  assert.equal(q.steps, undefined);
  assert.equal(q.detail, undefined);
  assert.deepEqual(q.choices.map((c) => !!c.stays), [false, false, true]);
});

test('boxes tick by digit, and Next is reached by arrows', () => {
  const q = findQuestion(screen('several-boxes'));
  assert.deepEqual(labels(q), ['Contract', 'On site', 'Type something else', 'Next']);
  assert.deepEqual(q.choices.map((c) => c.checked), [false, false, false, undefined]);
  assert.deepEqual(keys(q), [['1'], ['2'], [DOWN, DOWN], [DOWN, DOWN, DOWN, '\r']]);
  assert.equal(findQuestion(screen('one-boxes')).choices.at(-1).stays, undefined);
});

test('with the mark on Next or Submit, where digits do nothing, boxes tick by arrows', () => {
  const q = findQuestion(screen('one-boxes-submit'));
  assert.deepEqual(q.choices.map((c) => c.checked), [true, false, false, undefined]);
  assert.deepEqual(keys(q), [[UP, UP, UP, ' '], [UP, UP, ' '], [UP], ['\r']]);
  assert.equal(q.choices.at(-1).selected, true);
});

test('the review step shows your answers', () => {
  const q = findQuestion(screen('review'));
  assert.deepEqual(labels(q), ['Submit answers', 'Cancel']);
  assert.equal(q.detail.at(-1), 'Trade-offs:  Contract');
  assert.deepEqual(names(q), ['Two years', 'Trade-offs', 'Submit']);
  assert.ok(!q.choices.some((c) => c.stays));
  assert.equal(findQuestion(screen('narrow-review')).choices.length, 2);
});

test('a narrow terminal wraps the names, the question and your own words', () => {
  const q = findQuestion(screen('narrow'));
  assert.equal(q.prompt, 'Which would you pick if you could only have one of these two years from now?');
  assert.deepEqual(names(q), ['Two years out', 'Trade-offs', 'What blocks it', 'Submit']);
  assert.equal(findQuestion(screen('narrow-next')).choices[2].label, 'my own words here that go on for more than one row');
});

test('a short terminal hides choices, and says how many', () => {
  const q = findQuestion(screen('short'));
  assert.deepEqual(labels(q), ['Contract', 'On site', 'Next']);
  assert.ok(q.detail.includes('1 more in the terminal'));
  // Past your own row, which is hidden.
  assert.deepEqual(q.choices.at(-1).keys, [DOWN, DOWN, '\r']);
  const scrolled = findQuestion(screen('short-next'));
  assert.deepEqual(scrolled.choices.map((c) => c.key), ['2', '3', 'next']);
  assert.equal(scrolled.choices[1].typed, true);
});

test('no buttons while keys would land in your words, yet it still asks', () => {
  for (const name of ['locked', 'one-own-row']) {
    assert.equal(findQuestion(screen(name)), null, name);
    assert.ok(looksLikePicker(screen(name)), name);
    assert.ok(asksWhileWorking(screen(name)), name);
  }
});

test('a card answered since, or one only quoted, is no card', () => {
  const after = ['● Thanks.', '', '─'.repeat(60), '❯ ', '─'.repeat(60)];
  assert.equal(claudeAsk([...screen('several'), ...after]), undefined);
  assert.equal(claudeAsk(screen('several').slice(1)), undefined);
});

test('the folder trust prompt reads with its footer in small letters', () => {
  const q = findQuestion([
    '─'.repeat(60), ' Trust this folder?', ' /repos/shop', '', ' Files here can run code without asking. Learn more', '',
    ' ❯ No, exit', '   Yes, I trust this folder', '', ' enter to confirm · esc to cancel',
  ]);
  assert.deepEqual(labels(q), ['No, exit', 'Yes, I trust this folder']);
});

test('a working thread asks with a question or a permission prompt, not a menu you opened', () => {
  assert.ok(asksWhileWorking(screen('several')));
  assert.ok(askedYou(findQuestion(screen('several'))));
  assert.ok(asksWhileWorking(['─'.repeat(50), ' Bash command', '', '   touch a', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel']));
  const model = [' Select model', '', ' ❯ 1. Default', '   2. Haiku', '', ' ↑/↓ to navigate · enter to save · esc to cancel'];
  assert.equal(asksWhileWorking(model), false);
  assert.ok(stillAsks(model));
});

test('the current question is told by its colours, and the answered ones by their ticks', async () => {
  const bytes = readFileSync(new URL('./fixtures/claude-ask/colours-112x40.bin', import.meta.url));
  const q = findQuestion(await replayScreen((o) => new xterm.Terminal(o), bytes, { cols: 112, rows: 40 }));
  assert.deepEqual(q.steps, [
    { label: 'Runway', answered: true, now: false },
    { label: 'Extras', answered: false, now: true },
    { label: 'Finish', answered: false, now: false },
    { label: 'Submit', answered: false, now: false },
  ]);
  assert.equal(stepLine(q.steps), 'Question 2 of 3');
});

test('the first and the last page are told too, once marked', () => {
  const at = (from, to) => stepLine(findQuestion(screen('review').map((l) => (l.includes('Ask') ? l.replace(from, to) : l))).steps);
  assert.equal(at(/Ask {2}/, 'Ask ▸'), 'Question 1 of 2');
  assert.equal(at(' Submit', '▸Submit'), 'Check your answers');
});

test("a number in a note is no choice, nor is a short terminal's count of rows above", () => {
  const q = findQuestion([
    '─'.repeat(60), '  Ask · Pick', '', '  Which?', '  ❯ 1. Web', '       2. in its note.', '    2. App', '    3. Type something else',
    ' ↑ 3 more lines', '  enter to select · esc to cancel',
  ]);
  assert.deepEqual(labels(q), ['Web', 'App', 'Type something else']);
  assert.equal(q.choices[0].note, '2. in its note.');
});

test("a short terminal's top is read back, and what it hides counted, from the one row that says both", () => {
  const rows = ['● Two things.', '', ...screen('short-top-off')];
  while (!rows.at(-1)) rows.pop();
  assert.ok(rows.at(-2).startsWith(' ↑ 1 more line · +2 more options'));
  const q = findQuestion(rows.slice(screenStart(rows, 12)));
  assert.equal(q.prompt, 'How should the web shop handle failed payment or order retries?');
  assert.deepEqual(names(q), ['Retries', 'Checks', 'Submit']);
  assert.deepEqual(q.detail, ['2 more in the terminal']);
  assert.deepEqual(q.choices.map((c) => [c.label, !!c.typed]), [['Automatic retry', false], ['Manual retry', false]]);
});
