import test from 'node:test';
import assert from 'node:assert/strict';
import { edge, headingInto, keyPick, menuTop, PICK_WAIT_MS, recall, step, subStart, subTop, TYPE_GAP_MS, typeAhead, typedKey } from '../src/nebula/menuKeys.ts';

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

// A thread's menu, as far as typing goes: A and F are shortcuts, and Agent
// and Archive start with one of them.
const thread = [
  { label: 'Send a prompt…' },
  { label: 'Mark active', keys: 'A' },
  { label: 'Flag for follow-up', keys: 'F' },
  { label: 'Label' },
  { label: 'Agent' },
  { label: 'Archive' },
  { label: 'Delete…', destructive: true },
];

test("a shortcut's letter picks its item at once when nothing else starts with it", () => {
  assert.deepEqual(typedKey(thread, 0, null, 'f', 1000), { pick: 2 });
  assert.deepEqual(typedKey(thread, 0, null, 'F', 1000), { pick: 2 });
});

test('a shortcut that other items start with lights its item and waits for the pause: the pick is the caller\'s, after it', () => {
  assert.deepEqual(typedKey(thread, 0, null, 'a', 1000), { hover: 1, typed: { text: 'a', at: 1000 }, wait: true });
});

test('typed on within the pause, the shortcut letter was the start of a word: "ag" is Agent, "ar" is Archive, and nothing is picked', () => {
  const a = typedKey(thread, 0, null, 'a', 1000);
  assert.deepEqual(typedKey(thread, a.hover, a.typed, 'g', 1300), { hover: 4, typed: { text: 'ag', at: 1300 } });
  assert.deepEqual(typedKey(thread, a.hover, a.typed, 'r', 1300), { hover: 5, typed: { text: 'ar', at: 1300 } });
});

test('the shortcut letter again steps through the items that start with it, picking none', () => {
  let t = typedKey(thread, 0, null, 'a', 1000);
  t = typedKey(thread, t.hover, t.typed, 'a', 1200);
  assert.deepEqual(t, { hover: 4, typed: { text: 'aa', at: 1200 } }, 'Agent');
  t = typedKey(thread, t.hover, t.typed, 'a', 1400);
  assert.deepEqual(t, { hover: 5, typed: { text: 'aaa', at: 1400 } }, 'Archive');
  t = typedKey(thread, t.hover, t.typed, 'a', 1600);
  assert.deepEqual(t, { hover: 4, typed: { text: 'aaaa', at: 1600 } }, 'round to Agent, not to the shortcut');
});

test("inside a word a shortcut's letter is just a letter, and after a pause it is a shortcut again", () => {
  const l = typedKey(thread, 0, null, 'l', 1000);
  assert.deepEqual(l, { hover: 3, typed: { text: 'l', at: 1000 } });
  assert.deepEqual(typedKey(thread, l.hover, l.typed, 'a', 1300), { hover: 3, typed: { text: 'la', at: 1300 } }, '"la" stays on Label and marks nothing');
  assert.deepEqual(typedKey(thread, l.hover, l.typed, 'f', 1300), { hover: 3, typed: { text: 'lf', at: 1300 } }, 'F inside a word flags nothing');
  assert.deepEqual(typedKey(thread, l.hover, l.typed, 'a', 1000 + 701), { hover: 1, typed: { text: 'a', at: 1701 }, wait: true });
});

test('typing never picks an item that deletes: its letter only moves the highlight to it, even shown as its shortcut', () => {
  assert.deepEqual(typedKey(thread, 0, null, 'd', 1000), { hover: 6, typed: { text: 'd', at: 1000 } });
  const keyed = [{ label: 'Open' }, { label: 'Delete…', destructive: true, keys: 'D' }, { label: 'Remove worktree', destructive: true, keys: 'X' }];
  assert.equal(keyPick(keyed, 'd'), -1);
  assert.deepEqual(typedKey(keyed, 0, null, 'd', 1000), { hover: 1, typed: { text: 'd', at: 1000 } });
  assert.deepEqual(typedKey(keyed, 0, null, 'x', 1000), { hover: 0, typed: { text: 'x', at: 1000 } }, 'no label starts with x: nothing moves, nothing is picked');
});

test('a shortcut whose item cannot be picked is a plain letter', () => {
  const list = [{ label: 'Mark active', keys: 'A', disabled: 'archived' }, { label: 'Agent' }];
  assert.deepEqual(typedKey(list, 0, null, 'a', 1000), { hover: 1, typed: { text: 'a', at: 1000 } });
});

test('a submenu opened from the keyboard starts on the ticked choice, else on the first item that can be picked', () => {
  const label = [{ label: 'Color…' }, { label: 'Tags…' }, { label: 'No priority', checked: false, radio: true }, { label: 'High priority', checked: true, radio: true }];
  assert.equal(subStart(label), 3);
  assert.equal(subStart([{ label: 'Restart', disabled: 'busy' }, { label: 'Continue…' }]), 1);
  assert.equal(subStart([{ label: 'Wrap lines', checked: true }, { label: 'Other' }]), 0, 'a ticked checkbox is not a choice of several');
  assert.equal(subStart([{ label: 'A' }, { label: 'B', checked: true, radio: true, disabled: 'no' }]), 0);
});

test('a submenu sits level with its item, moves up where the window ends, and never starts above the window', () => {
  assert.equal(subTop(200, 5, 150, 100, 800), 195, 'room below: level with the item, less its own rim');
  assert.equal(subTop(300, 5, 250, 300, 800), 242, 'its bottom at the window margin: 300 + 242 + 250 = 792');
  assert.equal(subTop(300, 5, 784, 8, 800), 0, 'as tall as the window allows: from the margin, where the menu starts');
  assert.equal(subTop(10, 5, 784, 200, 800), -192, 'with the menu lower down, up to the margin and no further');
  assert.equal(subTop(-300, 5, 150, 8, 800), 0, 'its item scrolled away above the menu: at the margin, not off the window');
});

test("a shortcut letter that other items start with waits 400 ms for a second letter, less than the gap that still spells a word", () => {
  assert.equal(PICK_WAIT_MS, 400);
  assert.ok(PICK_WAIT_MS < TYPE_GAP_MS);
});
