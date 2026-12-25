import test from 'node:test';
import assert from 'node:assert/strict';

const { byName } = await import('../src/nebula/byName.ts');

const named = (...names) => names.map((name) => ({ name }));

test('a menu of projects goes from A to Z, whatever the case, and counts numbers', () => {
  assert.deepEqual(
    byName(named('nebula', 'site-10', 'MyFinance', 'ableton-helper', 'site-2', 'Ideas')).map((p) => p.name),
    ['ableton-helper', 'Ideas', 'MyFinance', 'nebula', 'site-2', 'site-10'],
  );
});

test('the list it was given keeps its own order', () => {
  const sidebar = named('b', 'a');
  byName(sidebar);
  assert.deepEqual(sidebar.map((p) => p.name), ['b', 'a']);
});
