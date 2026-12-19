import test from 'node:test';
import assert from 'node:assert/strict';
import { cardLevel, levelThere, levelToWrite } from '../src/nebula/machineLevel.ts';

const repo = '/data/repos/shop';

test("a machine's level is its project's own, else its own default, else Ask me", () => {
  assert.equal(levelThere({ projects: { [repo]: { permissions: 'free' } } }, { permissionsDefault: 'review' }, repo), 'free');
  assert.equal(levelThere({ projects: { '/other': { permissions: 'free' } } }, { permissionsDefault: 'review' }, repo), 'review');
  assert.equal(levelThere({}, {}, repo), 'ask');
  assert.equal(levelThere({ projects: { [repo]: { permissions: 'nonsense' } } }, {}, repo), 'ask');
});

test('a card that says Run free while its machine still asks is put right', () => {
  assert.equal(cardLevel({ permissions: 'free' }, undefined, 'ask'), 'ask');
  // This Mac's default isn't the other machine's.
  assert.equal(cardLevel(null, 'free', 'ask'), 'ask');
  assert.equal(cardLevel({ permissions: 'ask' }, 'free', 'free'), 'free');
});

test('a card that already says it is left alone', () => {
  assert.equal(cardLevel(null, undefined, 'ask'), null);
  assert.equal(cardLevel({}, 'free', 'free'), null);
  assert.equal(cardLevel({ permissions: 'review' }, 'free', 'review'), null);
});

test('a pick is written as it is, and "use the default" as the level it names here', () => {
  assert.equal(levelToWrite('free', undefined), 'free');
  assert.equal(levelToWrite('ask', 'free'), 'ask');
  assert.equal(levelToWrite(undefined, 'review'), 'review');
  assert.equal(levelToWrite(undefined, undefined), 'ask');
});
