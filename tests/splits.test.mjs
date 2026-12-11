import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arrangementFor,
  cardsOf,
  closeCard,
  dropZone,
  gridOf,
  layout,
  neighbour,
  parseLayouts,
  px,
  resizeSplit,
  setCard,
  single,
  splitCard,
} from '../src/nebula/splits.ts';

const card = (id, view = 'empty', thread) => (thread ? { id, view, thread } : { id, view });
const views = (arr) => cardsOf(arr.root).map((c) => `${c.id}:${c.view}`);

test('splitting right puts the new card on the right, half each, and focuses it', () => {
  const a = splitCard(single('read', 'r'), 'r', 'right', card('t', 'terminal'));
  assert.deepEqual(a, {
    root: { dir: 'row', ratio: 0.5, a: { card: { id: 'r', view: 'read' } }, b: { card: { id: 't', view: 'terminal' } } },
    focus: 't',
  });
});

test('splitting at the top or left puts the new card first', () => {
  const top = splitCard(single('read', 'r'), 'r', 'top', card('n'));
  assert.equal(top.root.dir, 'col');
  assert.deepEqual(views(top), ['n:empty', 'r:read']);
  const left = splitCard(single('read', 'r'), 'r', 'left', card('n'));
  assert.equal(left.root.dir, 'row');
  assert.deepEqual(views(left), ['n:empty', 'r:read']);
});

test('a fifth card is refused', () => {
  let a = single('read', 'c1');
  a = splitCard(a, 'c1', 'right', card('c2'));
  a = splitCard(a, 'c2', 'bottom', card('c3'));
  a = splitCard(a, 'c1', 'bottom', card('c4'));
  assert.equal(cardsOf(a.root).length, 4);
  assert.equal(splitCard(a, 'c4', 'right', card('c5')), a);
});

test('closing a card gives its space to its neighbour, and the focus with it', () => {
  let a = single('read', 'r');
  a = splitCard(a, 'r', 'right', card('t', 'terminal'));
  a = splitCard(a, 't', 'bottom', card('f', 'files'));
  // r | (t / f): closing r hands the whole width to the column, focus to t.
  const closed = closeCard({ ...a, focus: 'r' }, 'r');
  assert.deepEqual(closed, {
    root: { dir: 'col', ratio: 0.5, a: { card: { id: 't', view: 'terminal' } }, b: { card: { id: 'f', view: 'files' } } },
    focus: 't',
  });
  // Closing f lets t take the right half again; the focus on r stays.
  const g = closeCard({ ...a, focus: 'r' }, 'f');
  assert.deepEqual(views(g), ['r:read', 't:terminal']);
  assert.equal(g.focus, 'r');
});

test('the last card does not close', () => {
  const a = single('terminal', 'only');
  assert.equal(closeCard(a, 'only'), a);
});

test('a split resizes within 15% to 85%', () => {
  const a = splitCard(single('read', 'r'), 'r', 'right', card('t'));
  assert.equal(resizeSplit(a, '', 0.7).root.ratio, 0.7);
  assert.equal(resizeSplit(a, '', 0.02).root.ratio, 0.15);
  assert.equal(resizeSplit(a, '', 1.4).root.ratio, 0.85);
});

test('cards lie edge to edge with a gap between and padding round them', () => {
  const a = resizeSplit(splitCard(single('read', 'r'), 'r', 'right', card('t')), '', 0.6);
  const { cards, gutters } = layout(a.root, 6, 6);
  // On a 1006 by 506 canvas: 994 wide inside the padding.
  const [left, right] = cards.map((c) => px(c.box, 1006, 506));
  assert.deepEqual(left, { x: 6, y: 6, w: 994 * 0.6 - 3, h: 494 });
  assert.deepEqual(right, { x: 6 + 994 * 0.6 + 3, y: 6, w: 994 * 0.4 - 3, h: 494 });
  assert.equal(gutters.length, 1);
  const g = px(gutters[0].box, 1006, 506);
  assert.deepEqual(g, { x: 6 + 994 * 0.6 - 3, y: 6, w: 6, h: 494 });
});

test('focus moves to the card that lies in that direction', () => {
  // (a / c) | (b / d): a 2 by 2.
  const g = gridOf(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']);
  assert.equal(neighbour(g, 'a', 'right'), 'b');
  assert.equal(neighbour(g, 'a', 'down'), 'c');
  assert.equal(neighbour(g, 'd', 'left'), 'c');
  assert.equal(neighbour(g, 'd', 'up'), 'b');
  assert.equal(neighbour(g, 'a', 'left'), null);
  assert.equal(neighbour(g, 'a', 'up'), null);
});

test('moving across a tall card picks the nearest one overlapping most', () => {
  // r | (t / f) with the column split 70/30: from r, right goes to t.
  let a = single('read', 'r');
  a = splitCard(a, 'r', 'right', card('t'));
  a = splitCard(a, 't', 'bottom', card('f'));
  a = resizeSplit(a, 'b', 0.7);
  assert.equal(neighbour(a, 'r', 'right'), 't');
  assert.equal(neighbour(a, 'f', 'left'), 'r');
  assert.equal(neighbour(a, 'f', 'up'), 't');
});

test('a dragged view lands on the nearest edge, or in the middle', () => {
  assert.equal(dropZone(0.1, 0.5), 'left');
  assert.equal(dropZone(0.9, 0.4), 'right');
  assert.equal(dropZone(0.5, 0.05), 'top');
  assert.equal(dropZone(0.45, 0.95), 'bottom');
  assert.equal(dropZone(0.5, 0.5), 'center');
});

test('the grid lays out one to four threads', () => {
  assert.equal(gridOf([]), null);
  assert.deepEqual(gridOf(['x']), { root: { card: { id: 'grid:x', view: 'terminal', thread: 'x' } }, focus: 'grid:x' });
  const three = gridOf(['x', 'y', 'z']);
  assert.equal(three.root.dir, 'row');
  assert.equal(three.root.b.dir, 'col');
  // Reading order across the top row, then the bottom: 1 2 / 3 4; the fifth waits.
  const four = gridOf(['1', '2', '3', '4', '5']);
  assert.deepEqual(cardsOf(four.root).map((c) => c.thread), ['1', '3', '2', '4']);
  assert.equal(neighbour(four, 'grid:1', 'right'), 'grid:2');
  assert.equal(neighbour(four, 'grid:1', 'down'), 'grid:3');
});

test('saved arrangements read back, and garbled ones are dropped', () => {
  const good = splitCard(single('read', 'r'), 'r', 'right', card('t', 'terminal', 'agent-9'));
  const text = JSON.stringify({
    wt1: good,
    wt2: { root: { card: { id: 'x', view: 'spreadsheet' } }, focus: 'x' },
    wt3: { root: { dir: 'row', ratio: 0.5, a: { card: { id: 'd', view: 'read' } }, b: { card: { id: 'd', view: 'files' } } }, focus: 'd' },
    wt4: { root: { dir: 'diagonal', ratio: 0.5 }, focus: 'x' },
    wt5: { root: { dir: 'row', ratio: 9, a: { card: { id: 'p', view: 'read' } }, b: { card: { id: 'q', view: 'files' } } }, focus: 'gone' },
  });
  const read = parseLayouts(text);
  assert.deepEqual(Object.keys(read), ['wt1', 'wt5']);
  assert.deepEqual(read.wt1, good);
  // Out-of-range ratios are clamped and a stale focus falls to the first card.
  assert.equal(read.wt5.root.ratio, 0.85);
  assert.equal(read.wt5.focus, 'p');
  assert.deepEqual(parseLayouts('{oops'), {});
  assert.deepEqual(parseLayouts(null), {});
});

test('more than four saved cards is refused', () => {
  const leaf = (id) => ({ card: { id, view: 'read' } });
  const five = { dir: 'row', ratio: 0.5, a: { dir: 'row', ratio: 0.5, a: leaf('1'), b: leaf('2') }, b: { dir: 'row', ratio: 0.5, a: leaf('3'), b: { dir: 'row', ratio: 0.5, a: leaf('4'), b: leaf('5') } } };
  assert.deepEqual(parseLayouts(JSON.stringify({ w: { root: five, focus: '1' } })), {});
});

test('a worktree with nothing saved starts as one card; a gone thread falls back to the open one', () => {
  assert.deepEqual(arrangementFor({}, 'wt', 'terminal', () => true), { root: { card: { id: 'wt:main', view: 'terminal' } }, focus: 'wt:main' });
  const saved = { wt: splitCard(single('read', 'r'), 'r', 'right', card('o', 'terminal', 'gone-agent')) };
  const a = arrangementFor(saved, 'wt', 'terminal', (id) => id !== 'gone-agent');
  assert.deepEqual(cardsOf(a.root), [{ id: 'r', view: 'read' }, { id: 'o', view: 'terminal' }]);
});

test('changing a card keeps the others and drops a cleared thread', () => {
  const a = splitCard(single('read', 'r'), 'r', 'right', card('o', 'terminal', 'x'));
  const b = setCard(a, 'o', { view: 'read', thread: undefined });
  assert.deepEqual(cardsOf(b.root), [{ id: 'r', view: 'read' }, { id: 'o', view: 'read' }]);
});
