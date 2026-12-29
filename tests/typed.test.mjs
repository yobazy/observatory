import test from 'node:test';
import assert from 'node:assert/strict';
import { afterKeys, forgetKeys, isReport, noteKeys, promptKeys, rubOut, unsentLine, stopKeys } from '../src/nebula/typed.ts';

test('keys typed build up the line, and Enter empties it', () => {
  assert.equal(afterKeys('', 'cool yeah'), 'cool yeah');
  assert.equal(afterKeys('cool', ' yeah\x7f\x7f'), 'cool ye');
  assert.equal(afterKeys('cool yeah', '\r'), '');
  assert.equal(afterKeys('', 'one\rtwo'), 'two');
});

test('Shift-Enter and pastes stay on the line', () => {
  assert.equal(afterKeys('a', '\x1b\rb'), 'a\nb');
  assert.equal(afterKeys('see ', '\x1b[200~x\r\ny\x1b[201~'), 'see x\ny');
});

test('Ctrl-C and Ctrl-U clear it', () => {
  assert.equal(afterKeys('draft', '\x03'), '');
  assert.equal(afterKeys('draft', '\x15'), '');
});

test('a key that moves the cursor makes it unknown until Enter', () => {
  assert.equal(afterKeys('draft', '\x1b[D'), null);
  assert.equal(afterKeys(null, 'more'), null);
  assert.equal(afterKeys(null, '\r'), '');
  assert.equal(afterKeys('', '\x1b[A\rnext'), 'next');
  assert.equal(afterKeys('', '\t'), null);
});

test('the line is kept per agent, and rubbed out from the end', () => {
  noteKeys('a1', 'héllo 👋');
  assert.equal(unsentLine('a1'), 'héllo 👋');
  assert.equal(rubOut(unsentLine('a1')), '\x7f'.repeat(7));
  noteKeys('a1', rubOut(unsentLine('a1')));
  assert.equal(unsentLine('a1'), '');
  noteKeys('a2', 'x\x1b[A');
  assert.equal(unsentLine('a2'), null);
  forgetKeys('a2');
  assert.equal(unsentLine('a2'), '');
});

test("the terminal's own mouse and focus reports aren't keys", () => {
  assert.equal(isReport('\x1b[<35;12;7M'), true, 'a mouse move');
  assert.equal(isReport('\x1b[<0;3;4M\x1b[<0;3;4m'), true, 'a click');
  assert.equal(isReport('\x1b[I'), true, 'focus in');
  assert.equal(isReport('\x1b[O'), true, 'focus out');
  assert.equal(isReport('\x1b[M #!'), true, 'an old-style mouse report');
  assert.equal(isReport('a'), false);
  assert.equal(isReport('\x1b[D'), false, 'an arrow key');
  assert.equal(isReport('\x1b[<35;12;7Mx'), false, 'a key after a report');
  noteKeys('t-report', 'draft');
  noteKeys('t-report', '\x1b[<35;1;1M');
  assert.equal(unsentLine('t-report'), 'draft', 'a mouse move leaves the draft known');
  forgetKeys('t-report');
});

test('a prompt goes to Codex as a paste, so the Enter after it sends it', () => {
  // Codex reads fast keystrokes as a paste and the Enter after them as a
  // line break in it; a real paste leaves the Enter a submit.
  assert.equal(promptKeys('codex', 'ship it'), '\x1b[200~ship it\x1b[201~');
  assert.equal(promptKeys('codex', 'one\ntwo'), '\x1b[200~one\ntwo\x1b[201~');
  // Claude Code folds a pasted line into a placeholder, so one line is typed.
  assert.equal(promptKeys('claude', 'ship it'), 'ship it');
  assert.equal(promptKeys('claude', 'one\ntwo'), '\x1b[200~one\ntwo\x1b[201~');
  assert.equal(promptKeys(undefined, 'ls'), 'ls');
  // What's on the line is told the same either way.
  assert.equal(afterKeys('', promptKeys('codex', 'ship it')), 'ship it');
});

test('stopping a turn is one Esc, and two for OpenCode, which asks again', () => {
  assert.deepEqual(stopKeys('claude'), ['\x1b']);
  assert.deepEqual(stopKeys('open_code'), ['\x1b', '\x1b']);
});

test('a message ending in a file reference ends in a space, so Enter sends it rather than pick from the file list', () => {
  const paste = '@"/Users/b/Application Support/pastes/paste-1.txt"';
  assert.equal(promptKeys('claude', paste), `${paste} `);
  assert.equal(promptKeys('claude', `what is this\n\n${paste}`), `\x1b[200~what is this\n\n${paste} \x1b[201~`);
  assert.equal(promptKeys('claude', '@/a.txt '), '@/a.txt ');
  assert.equal(promptKeys('claude', '@/a.txt\nthat one'), '\x1b[200~@/a.txt\nthat one\x1b[201~');
});
