import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import xterm from '@xterm/xterm';
import { replayScreen } from '../src/nebula/replay.ts';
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

const recorded = (f) => replayScreen((o) => new xterm.Terminal(o), readFileSync(new URL(`../src-tauri/src/health/fixtures/${f}`, import.meta.url)), { cols: 100, rows: 30 });
const said = (rows) => rows?.map((r) => r.replace(/\u00a0/g, ' ').trim()).filter(Boolean);

test('the input box is found on recorded Claude Code and Codex screens', async () => {
  assert.deepEqual(said(inputBox(await recorded('claude-typed.raw'))), ['❯ please dont delete']);
  assert.deepEqual(said(inputBox(await recorded('claude-quote.raw'))), ['❯ <div', 'id="x"', '>']);
  assert.deepEqual(said(inputBox(await recorded('codex-typed.raw'))), ['› please dont delete']);
  assert.deepEqual(said(inputBox(await recorded('codex-quote.raw'))), ['› <div', 'id="x"', '>']);
  // Shaded, with no rules: two in its output don't pass for the box.
  const shaded = await recorded('codex-shaded.raw');
  assert.match(inputBox(['────────', '• Ran the tests', '────────', ...shaded])[0], /^› Ask Codex/);
});

test('a tall draft is read whole, OpenCode by its bar, and a screen with no box is unknown', () => {
  const tall = ['› 1 decline. None of these yet', '', '  What to change: bigger', '  and bolder', '', '  gpt · 80% left'];
  assert.deepEqual(inputBox(['› an earlier one', '• Done.', ...tall]), tall);
  // Recorded from OpenCode 1.19.6.
  const open = ['             ┃', '             ┃  [Pasted ~6 lines]', '             ┃', '             ┃  Build · Big Pickle OpenCode', '             ╹▀▀▀▀▀▀▀▀▀▀▀▀', '              tab agents  ctrl+p commands'];
  assert.deepEqual(inputBox(['  ┃  an earlier message', '', ...open]), open.slice(0, 4));
  assert.deepEqual(inputBox(box('  its last line, the first scrolled out')), ['  its last line, the first scrolled out']);
  assert.equal(inputBox(['Building…', '12 files', 'done']), null);
});
