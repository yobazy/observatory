import test from 'node:test';
import assert from 'node:assert/strict';
import { foldsMessage, messageOpen, onMessageOpen, setMessageOpen } from '../src/nebula/messageFold.ts';

test('a question and a few short paragraphs stay whole', () => {
  assert.equal(foldsMessage('does the badge fix need a test?'), false);
  assert.equal(foldsMessage('Two things.\n\nFirst, rename it.\n\nThen run the checks again and tell me what failed.'), false);
});

test('a pasted log of forty lines folds', () => {
  assert.equal(foldsMessage(Array.from({ length: 40 }, (_, i) => `WARN seq=${i} applied late`).join('\n')), true);
});

test('one long paragraph folds by the lines it wraps to, though it has no line breaks', () => {
  assert.equal(foldsMessage('word '.repeat(400)), true);
});

test('empty lines count: a brief of many short paragraphs folds', () => {
  assert.equal(foldsMessage('Do this.\n\n'.repeat(12)), true);
});

test('a message you opened stays open, folds again when you say, and its row hears of both', () => {
  let heard = 0;
  const stop = onMessageOpen(() => heard++);
  assert.equal(messageOpen('t:1'), false);
  setMessageOpen('t:1', true);
  assert.equal(messageOpen('t:1'), true);
  assert.equal(messageOpen('t:2'), false);
  setMessageOpen('t:1', true);
  assert.equal(heard, 1);
  setMessageOpen('t:1', false);
  assert.equal(messageOpen('t:1'), false);
  assert.equal(heard, 2);
  stop();
  setMessageOpen('t:1', true);
  assert.equal(heard, 2);
});

test('with a great many opened, the oldest are forgotten and the newest kept', () => {
  for (let i = 0; i < 5000; i++) setMessageOpen(`many:${i}`, true);
  assert.equal(messageOpen('many:0'), false);
  assert.equal(messageOpen('many:4999'), true);
});
