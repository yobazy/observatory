import test from 'node:test';
import assert from 'node:assert/strict';
import { foldsMessage, messageLines, messageOpen, setMessageOpen } from '../src/nebula/messageFold.ts';

test('a few lines of yours stay whole', () => {
  assert.equal(foldsMessage('does the badge fix need a test?'), false);
  assert.equal(foldsMessage(Array.from({ length: 14 }, (_, i) => `line ${i}`).join('\n')), false);
});

test('a message past fourteen lines folds', () => {
  assert.equal(foldsMessage(Array.from({ length: 15 }, (_, i) => `line ${i}`).join('\n')), true);
});

test('one long paragraph counts the lines it wraps to', () => {
  assert.equal(messageLines('x'.repeat(60)), 1);
  assert.equal(messageLines('x'.repeat(61)), 2);
  // 840 characters wrap to 14 lines of 60; five more start a 15th.
  assert.equal(foldsMessage('word '.repeat(168)), false);
  assert.equal(foldsMessage('word '.repeat(169)), true);
});

test('empty lines count: a brief of short paragraphs folds', () => {
  assert.equal(messageLines('a\n\nb'), 3);
  assert.equal(foldsMessage('a\n\n'.repeat(8)), true);
});

test('a message you opened stays open, and folds again when you say', () => {
  assert.equal(messageOpen('t:1'), false);
  setMessageOpen('t:1', true);
  assert.equal(messageOpen('t:1'), true);
  setMessageOpen('t:1', false);
  assert.equal(messageOpen('t:1'), false);
});

test('past 512 opened messages the oldest is forgotten, not the newest', () => {
  for (let i = 0; i < 513; i++) setMessageOpen(`cap:${i}`, true);
  assert.equal(messageOpen('cap:0'), false);
  assert.equal(messageOpen('cap:1'), true);
  assert.equal(messageOpen('cap:512'), true);
});
