import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, insertHeard, recordingType } from '../src/web/dictationText.ts';

test('dictated words land at the cursor, spaced from the words around them', () => {
  const draft = 'please then commit';
  assert.deepEqual(insertHeard(draft, 'run the tests', { start: 6, end: 6, text: draft }), {
    text: 'please run the tests then commit',
    caret: 20,
  });
});

test('dictated words replace what was selected', () => {
  const draft = 'fix the bug now';
  assert.deepEqual(insertHeard(draft, 'run the tests', { start: 4, end: 11, text: draft }), {
    text: 'fix run the tests now',
    caret: 17,
  });
});

test('an empty box just gets the words, trimmed', () => {
  assert.deepEqual(insertHeard('', ' run the tests ', { start: 0, end: 0, text: '' }), { text: 'run the tests', caret: 13 });
  assert.deepEqual(insertHeard('', 'run the tests', null), { text: 'run the tests', caret: 13 });
});

test('no space goes before punctuation after the cursor', () => {
  const draft = 'ok.';
  assert.deepEqual(insertHeard(draft, 'go ahead', { start: 2, end: 2, text: draft }), { text: 'ok go ahead.', caret: 11 });
});

test('a draft changed while recording gets the words at its end', () => {
  assert.deepEqual(insertHeard('hello there', 'run the tests', { start: 0, end: 0, text: 'hello' }), {
    text: 'hello there run the tests',
    caret: 25,
  });
});

test('nothing heard leaves the draft as it was', () => {
  assert.deepEqual(insertHeard('keep', '  ', { start: 2, end: 2, text: 'keep' }), { text: 'keep', caret: 2 });
});

test('the recording format is the first one Whisper reads that the browser can record', () => {
  const chrome = (t) => t.startsWith('audio/webm');
  const safari = (t) => t === 'audio/mp4';
  assert.equal(recordingType(chrome), 'audio/webm;codecs=opus');
  assert.equal(recordingType(safari), 'audio/mp4');
  assert.equal(recordingType(() => false), '');
});

test('the recording clock reads minutes and seconds', () => {
  assert.equal(clock(7.9), '0:07');
  assert.equal(clock(72), '1:12');
  assert.equal(clock(-1), '0:00');
});
