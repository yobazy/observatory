import test from 'node:test';
import assert from 'node:assert/strict';
import { canPickUp, holdsFolded, inputBox, promptRows } from '../src/nebula/termDraft.ts';

const box = (line) => ['⏺ Done.', '', '────────────────────────────────', line, '────────────────────────────────', '  ? for shortcuts'];

test('a line with a folded paste or picture stays in the terminal', () => {
  assert.equal(holdsFolded('look at [Pasted text #1 +40 lines] please'), true);
  assert.equal(holdsFolded('[Pasted text #12]'), true);
  assert.equal(holdsFolded('what is in [Image #2]?'), true);
  assert.equal(holdsFolded('an [Image] in prose, or #1'), false);
  assert.equal(canPickUp('fix the cart', box('> fix the cart [Pasted text #1 +40 lines]')), false);
  assert.equal(canPickUp('fix the cart', box('> fix the cart [Image #1]')), false);
});

test('a plain line comes over, read off the keys or the screen', () => {
  assert.equal(canPickUp('fix the cart', box('> fix the cart')), true);
  // The screen couldn't be read: the keys alone decide.
  assert.equal(canPickUp('fix the cart', null), true);
  assert.equal(canPickUp('[Image #1] fix it', null), false);
});

test('only the input box counts, not a folded paste earlier in the output', () => {
  const screen = ['> [Pasted text #1 +40 lines]', '⏺ Read it.', ...box('> and now this')];
  assert.deepEqual(promptRows(screen), ['> and now this']);
  assert.equal(canPickUp('and now this', screen), true);
});

test('the older rounded box reads the same, and a screen with no box gives its last rows', () => {
  assert.deepEqual(promptRows(['out', '╭──────────╮', '│ > hi [Image #1] │', '╰──────────╯']), ['│ > hi [Image #1] │']);
  assert.deepEqual(promptRows(['a', 'b', 'c', 'd', 'e']), ['b', 'c', 'd', 'e']);
});

test('the input box is found by its rules or its prompt, a tall one whole, and is unknown with neither', () => {
  assert.deepEqual(inputBox(box('> hi')), ['> hi']);
  const tall = ['› 1 decline. None of these yet', '', '  What to change: bigger', '  and bolder', '', '  gpt · 80% left'];
  assert.deepEqual(inputBox(['› an earlier one', '• Done.', ...tall]), tall);
  assert.equal(inputBox(['  ┃  1 B', '  ┃', '  ~/repo  1.19.6']), null);
});
