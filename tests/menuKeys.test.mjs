import test from 'node:test';
import assert from 'node:assert/strict';
import { edge, headingInto, keyPick, menuTop, recall, step, typeAhead, typedKey } from '../src/nebula/menuKeys.ts';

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

test('a pointer going down the list is not heading into the submenu; one cutting across toward it is', () => {
  assert.equal(headingInto({ x: 100, y: 100 }, { x: 101, y: 128 }, 1), false, 'straight down, a pixel of drift');
  assert.equal(headingInto({ x: 100, y: 100 }, { x: 130, y: 120 }, 1), true, 'down and to the right, where it is');
  assert.equal(headingInto({ x: 100, y: 100 }, { x: 70, y: 120 }, 1), false, 'away from it');
  assert.equal(headingInto({ x: 100, y: 100 }, { x: 70, y: 120 }, -1), true, 'a submenu that opened to the left');
});

test('a menu opens below the pointer, above it when only that fits, and says when it has to sit under it', () => {
  assert.deepEqual(menuTop(100, 300, 800), { top: 100, under: false });
  assert.deepEqual(menuTop(600, 300, 800), { top: 300, under: false });
  assert.deepEqual(menuTop(400, 500, 800), { top: 292, under: true });
  assert.deepEqual(menuTop(400, 900, 800), { top: 8, under: true }, 'taller than the window: from its top');
});

test('a slow move is read from where the pointer was a moment ago, not from its last pixel', () => {
  // A pixel every 20ms, right and slightly down, toward a submenu on the right.
  const trail = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ x: 100 + i, y: 100 + i * 0.5, t: 1000 + i * 20 }));
  const now = { x: 107, y: 103.5 };
  assert.equal(headingInto(trail[6], now, 1), false, 'one pixel says nothing');
  assert.deepEqual(recall(trail, 1140), { x: 102, y: 101, t: 1040 });
  assert.equal(headingInto(recall(trail, 1140), now, 1), true);
});

test('with only fresh moves to go on, the oldest is used, and none gives nothing', () => {
  assert.deepEqual(recall([{ x: 1, y: 1, t: 990 }, { x: 5, y: 1, t: 995 }], 1000), { x: 1, y: 1, t: 990 });
  assert.equal(recall([], 1000), null);
});

test("a row's own letter picks its item at once, unless the item can't be picked; other letters pick nothing", () => {
  const list = [{ label: 'Archive' }, { label: 'Mark active', keys: 'A' }, { label: 'Flag for follow-up', keys: 'F', disabled: 'no' }, { label: 'Split', keys: '⌘D' }];
  assert.equal(keyPick(list, 'a'), 1);
  assert.equal(keyPick(list, 'f'), -1);
  assert.equal(keyPick(list, 'd'), -1);
  assert.equal(keyPick(list, 'r'), -1);
});

test("a letter on its own picks the item that shows it, but inside a word it's just a letter", () => {
  const list = [{ label: 'Mark active', keys: 'A' }, { label: 'Flag for follow-up', keys: 'F' }, { label: 'Label' }, { label: 'Agent' }, { label: 'Archive' }];
  assert.deepEqual(typedKey(list, 0, null, 'a', 1000), { pick: 0 });
  const l = typedKey(list, 0, null, 'l', 1000);
  assert.deepEqual(l, { hover: 2, typed: { text: 'l', at: 1000 } });
  assert.deepEqual(typedKey(list, l.hover, l.typed, 'a', 1300), { hover: 2, typed: { text: 'la', at: 1300 } }, '"la" stays on Label and marks nothing');
  assert.deepEqual(typedKey(list, l.hover, l.typed, 'a', 1000 + 701), { pick: 0 }, 'after a pause it is a letter on its own again');
});
