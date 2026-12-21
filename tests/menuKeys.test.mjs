import test from 'node:test';
import assert from 'node:assert/strict';
import { edge, step, typeAhead } from '../src/nebula/menuKeys.ts';

const items = [
  { label: 'Open' },
  { label: 'Open folder', disabled: 'on pc' },
  { label: 'Rename…' },
  { label: 'Review changes' },
  { label: 'Archive' },
  { label: 'Delete…', disabled: 'busy' },
];

test('the arrows pass over what cannot be picked, and go round the ends', () => {
  assert.equal(step(items, 0, 1), 2);
  assert.equal(step(items, 2, -1), 0);
  assert.equal(step(items, 4, 1), 0, 'past the disabled last item, round to the top');
  assert.equal(step(items, 0, -1), 4);
});

test('Home and End land on the first and last items that can be picked', () => {
  assert.equal(edge(items, 1), 0);
  assert.equal(edge(items, -1), 4);
  assert.equal(edge([{ label: 'a', disabled: 'no' }, { label: 'b' }], 1), 1);
});

test('with nothing to pick, the highlight stays put', () => {
  const none = [{ label: 'a', disabled: 'x' }, { label: 'b', disabled: 'y' }];
  assert.equal(step(none, 0, 1), 0);
});

test('a letter goes to the next item that starts with it, and the same letter again steps on', () => {
  let t = typeAhead(items, 0, null, 'r', 1000);
  assert.equal(t.hover, 2);
  t = typeAhead(items, t.hover, t.typed, 'r', 1200);
  assert.equal(t.hover, 3);
  t = typeAhead(items, t.hover, t.typed, 'r', 1400);
  assert.equal(t.hover, 2, 'round again');
});

test('letters typed close together spell the start of a label', () => {
  let t = typeAhead(items, 0, null, 'r', 1000);
  t = typeAhead(items, t.hover, t.typed, 'e', 1300);
  assert.equal(t.hover, 2, 'Rename still fits "re"');
  t = typeAhead(items, t.hover, t.typed, 'v', 1600);
  assert.equal(t.hover, 3, '"rev" is Review changes');
});

test('after a pause the next letter starts a new word', () => {
  let t = typeAhead(items, 0, null, 'r', 1000);
  t = typeAhead(items, t.hover, t.typed, 'a', 1000 + 701);
  assert.equal(t.hover, 4);
  assert.deepEqual(t.typed, { text: 'a', at: 1701 });
});

test('typing never lands on an item that cannot be picked, and no match leaves the highlight alone', () => {
  assert.equal(typeAhead(items, 2, null, 'd', 1000).hover, 2);
  assert.equal(typeAhead(items, 4, null, 'o', 1000).hover, 0, 'Open, not the disabled Open folder');
  assert.equal(typeAhead(items, 2, null, 'z', 1000).hover, 2);
});
