import test from 'node:test';
import assert from 'node:assert/strict';
import { WHERE, whereLabel } from '../src/nebula/settingsWhere.ts';
import { readFileSync } from 'node:fs';
import { HAND_ROWS } from '../src/nebula/settingsRows.ts';

test('with no other machine listed, no row says where it applies', () => {
  assert.equal(whereLabel('cleanup', 'This Mac', []), null);
  assert.equal(whereLabel('draft-command', 'This Mac', []), null);
});

test('a row that covers this machine alone says so, by the name Settings gives it', () => {
  assert.equal(whereLabel('status-hooks', 'This Mac', ['pc']), 'This Mac only');
  assert.equal(whereLabel('cleanup', 'This Mac', ['pc']), 'This Mac only');
  assert.equal(whereLabel('status-hooks', 'studio', ['pc', 'mini']), 'studio only');
  // The check before done runs where each thread does, by this app's switch.
  assert.equal(whereLabel('review-on', 'This Mac', ['pc']), null);
});

test('a value each machine keeps for itself names the other machine, or says each when there are several', () => {
  assert.equal(whereLabel('draft-command', 'This Mac', ['pc']), 'pc has its own');
  // pc's threads follow pc's default, not this one: the confusion this tag is for.
  assert.equal(whereLabel('permissions-default', 'This Mac', ['pc']), 'pc has its own');
  assert.equal(whereLabel('draft-command', 'This Mac', ['pc', 'mini']), 'Each machine has its own');
});

test('a row with nothing said of it has no tag', () => {
  assert.equal(whereLabel('no-such-row', 'This Mac', ['pc']), null);
});

test('every row tagged is a row Settings has', () => {
  // Hand-written rows by their id; rows declared as data by their key in settings.ts.
  const hand = new Set(HAND_ROWS.map((e) => e.id));
  const data = readFileSync(new URL('../src/nebula/settings.ts', import.meta.url), 'utf8');
  assert.deepEqual(Object.keys(WHERE).filter((id) => !hand.has(id) && !data.includes(`key: "${id}"`)), []);
});
