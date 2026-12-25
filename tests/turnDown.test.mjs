// Turning every option down and saying what to change (turnDown.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnDown, turnedDown, turnedDownWords } from '../src/nebula/turnDown.ts';

test('what to change goes as one line that approves nothing', () => {
  assert.equal(turnDown('Keep the price\n in view'), 'None of these, so nothing here is approved. Change this, then ask me again: Keep the price in view');
});

test('with nothing written it is the plain decline', () => {
  assert.equal(turnDown('  '), 'decline');
  assert.equal(turnedDown('decline'), '');
  assert.equal(turnedDownWords(''), 'None of these');
});

test('what was asked to change is read back, half-typed too', () => {
  assert.equal(turnedDown(turnDown('smaller ')), 'smaller ');
  assert.equal(turnedDownWords('smaller '), 'None of these: smaller');
});

test('an answer of your own turns nothing down', () => {
  assert.equal(turnedDown('A'), null);
  assert.equal(turnedDown('None of these feel right, go with blue'), null);
});
