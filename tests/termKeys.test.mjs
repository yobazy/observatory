import test from 'node:test';
import assert from 'node:assert/strict';
import { TERM_KEYS, keyBytes, readScale, scaledSize, stepScale, typedWithCtrl } from '../src/web/termKeyBytes.ts';

test('each key in the row sends the bytes a terminal keyboard sends', () => {
  const sent = Object.fromEntries(TERM_KEYS.map((k) => [k.label, keyBytes(k.id)]));
  assert.deepEqual(sent, {
    Esc: '\x1b',
    Tab: '\t',
    '⇧Tab': '\x1b[Z',
    '↑': '\x1b[A',
    '↓': '\x1b[B',
    '←': '\x1b[D',
    '→': '\x1b[C',
    '^C': '\x03',
    '^D': '\x04',
    '⏎': '\r',
  });
});

test('arrows switch to ESC O when the program asks for application cursor keys', () => {
  assert.equal(keyBytes('up', true), '\x1bOA');
  assert.equal(keyBytes('left', true), '\x1bOD');
  assert.equal(keyBytes('esc', true), '\x1b');
  assert.equal(keyBytes('backtab', true), '\x1b[Z');
});

test('with Ctrl armed, a typed c goes as ^C and Ctrl lets go', () => {
  assert.deepEqual(typedWithCtrl(true, 'c'), { data: '\x03', armed: false });
  // iOS capitalises the first letter of a field.
  assert.deepEqual(typedWithCtrl(true, 'C'), { data: '\x03', armed: false });
  assert.deepEqual(typedWithCtrl(true, '['), { data: '\x1b', armed: false });
});

test('Ctrl lets go after a key it does nothing to, which goes as typed', () => {
  assert.deepEqual(typedWithCtrl(true, '5'), { data: '5', armed: false });
  assert.deepEqual(typedWithCtrl(true, '\x1b[A'), { data: '\x1b[A', armed: false });
});

test('a word typed at once with Ctrl armed sends only its first letter as a control code', () => {
  assert.deepEqual(typedWithCtrl(true, 'ls'), { data: '\x0cs', armed: false });
});

test('without Ctrl, typing goes through untouched', () => {
  assert.deepEqual(typedWithCtrl(false, 'c'), { data: 'c', armed: false });
});

test('the text size stays between 70% and 160% in steps of ten', () => {
  assert.equal(stepScale(100, 1), 110);
  assert.equal(stepScale(160, 1), 160);
  assert.equal(stepScale(70, -1), 70);
  assert.equal(stepScale(75, -1), 70);
});

test('a saved text size reads back, and a missing or broken one is 100%', () => {
  assert.equal(readScale('130'), 130);
  assert.equal(readScale(null), 100);
  assert.equal(readScale(''), 100);
  assert.equal(readScale('big'), 100);
  assert.equal(readScale('400'), 160);
  assert.equal(readScale('10'), 70);
});

test('the scaled font size lands on a half point', () => {
  assert.equal(scaledSize(13, 100), 13);
  assert.equal(scaledSize(13, 130), 17);
  assert.equal(scaledSize(13, 70), 9);
  assert.equal(scaledSize(14, 110), 15.5);
});
