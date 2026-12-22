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

test("a project's page lists the copies other machines have of it, and nobody else's", async () => {
  const { copiesOf } = await import('../src/nebula/machineLevel.ts');
  const projects = { shop: { id: 'shop' }, docs: { id: 'docs' }, 'pc-shop': { id: 'pc-shop' }, 'pc-farm': { id: 'pc-farm' }, 'mini-shop': { id: 'mini-shop' } };
  const machineOf = { 'pc-shop': 'pc', 'pc-farm': 'pc', 'mini-shop': 'mini' };
  const twins = new Map([['pc-shop', 'shop'], ['mini-shop', 'shop']]);
  assert.deepEqual(copiesOf('shop', twins, projects, machineOf), [
    { project: { id: 'mini-shop' }, machine: 'mini' },
    { project: { id: 'pc-shop' }, machine: 'pc' },
  ]);
  assert.deepEqual(copiesOf('docs', twins, projects, machineOf), []);
  // A copy whose project has gone from the list (its machine dropped) isn't offered.
  assert.deepEqual(copiesOf('shop', new Map([['gone', 'shop']]), projects, machineOf), []);
});

test("a project's page says which machines it's on, unless that's this one alone", async () => {
  const { machinesLine } = await import('../src/nebula/machineLevel.ts');
  assert.equal(machinesLine(undefined, []), null);
  assert.equal(machinesLine('pc', []), 'On pc');
  assert.equal(machinesLine(null, [{ machine: 'pc' }]), 'Also on pc');
  assert.equal(machinesLine(null, [{ machine: 'mini' }, { machine: 'pc' }, { machine: 'pc' }]), 'Also on mini and pc');
});

test("the line under another machine's level says whose it is, and never passes off a level that wasn't read", async () => {
  const { thereLine } = await import('../src/nebula/machineLevel.ts');
  assert.equal(thereLine('pc', true, true), 'Threads on pc use this level, not the one above.');
  assert.equal(thereLine('pc', true, false), 'Asking pc for its level.');
  assert.equal(thereLine('pc', true, 'failed'), "Couldn't read pc's level. Picking one sets it there.");
  assert.equal(thereLine('pc', false, true), "pc isn't connected. This is its level when last connected.");
  assert.equal(thereLine('pc', false, 'failed'), "pc isn't connected, so its level can't be read.");
  assert.equal(thereLine('pc', false, false), "pc isn't connected, so its level can't be read.");
});
