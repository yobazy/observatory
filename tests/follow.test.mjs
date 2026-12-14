import test from 'node:test';
import assert from 'node:assert/strict';
import { gestureLeavesEnd, modifiedScrollKey, nextFollowing, scrollMarks, showsJump } from '../src/nebula/follow.ts';

// A view 500px tall over 2000px of thread, at its end.
const at = (scrollTop, scrollHeight = 2000, clientHeight = 500) => ({ scrollTop, scrollHeight, clientHeight });
const END = at(1500);

test('scrolling up yourself, with nothing growing, stops following', () => {
  assert.equal(nextFollowing({ following: true, programmatic: false, geometry: at(1400), previous: END, previousFromEnd: 0 }), false);
});

test('content growing or the view resizing is not you leaving the end', () => {
  // A picture loads above and the browser keeps scrollTop, so the end moves away.
  assert.equal(nextFollowing({ following: true, programmatic: false, geometry: at(1400, 2300), previous: END, previousFromEnd: 0 }), true);
  // Something shrinks and the browser pulls scrollTop back with it.
  assert.equal(nextFollowing({ following: true, programmatic: false, geometry: at(1300, 1800), previous: END, previousFromEnd: 0 }), true);
  // The reply box grows and the view gets shorter.
  assert.equal(nextFollowing({ following: true, programmatic: false, geometry: at(1450, 2000, 450), previous: END, previousFromEnd: 0 }), true);
});

test("the app's own scroll never changes following", () => {
  assert.equal(nextFollowing({ following: true, programmatic: true, geometry: at(200), previous: END, previousFromEnd: 0 }), true);
  assert.equal(nextFollowing({ following: false, programmatic: true, geometry: END, previous: at(200), previousFromEnd: 1300 }), false);
});

test('holding the scrollbar and dragging up leaves, even while it grows', () => {
  assert.equal(nextFollowing({ following: true, programmatic: false, held: true, geometry: at(1300, 2200), previous: END, previousFromEnd: 0 }), false);
});

test('a hair short of the end is still the end', () => {
  assert.equal(nextFollowing({ following: true, programmatic: false, geometry: at(1497), previous: END, previousFromEnd: 0 }), true);
  assert.equal(nextFollowing({ following: true, programmatic: false, geometry: at(1495), previous: END, previousFromEnd: 0 }), false);
});

test('coming back down takes following up again within 4px of the end', () => {
  assert.equal(nextFollowing({ following: false, programmatic: false, geometry: at(1490), previous: at(1200), previousFromEnd: 300 }), false);
  assert.equal(nextFollowing({ following: false, programmatic: false, geometry: at(1496), previous: at(1490), previousFromEnd: 10 }), true);
});

test('a reader who left stays left while the thread grows away from them', () => {
  // Near the end by height, but further from it than before: content came, you didn't move down.
  assert.equal(nextFollowing({ following: false, programmatic: false, geometry: at(1497, 2001), previous: at(1497), previousFromEnd: 3 }), false);
});

test('Jump to latest shows past 48px from the end, only once you left it', () => {
  assert.equal(showsJump(false, at(1452)), false);
  assert.equal(showsJump(false, at(1451)), true);
  assert.equal(showsJump(true, at(0)), false);
});

test('a wheel or key up leaves the end before its scroll comes, if there is anything above', () => {
  assert.equal(gestureLeavesEnd({ kind: 'wheel', deltaY: -40 }, END), true);
  assert.equal(gestureLeavesEnd({ kind: 'wheel', deltaY: 40 }, END), false);
  assert.equal(gestureLeavesEnd({ kind: 'wheel', deltaY: -40 }, at(0, 400)), false);
  assert.equal(gestureLeavesEnd({ kind: 'key', key: 'PageUp' }, END), true);
  assert.equal(gestureLeavesEnd({ kind: 'key', key: 'Home' }, END), true);
  assert.equal(gestureLeavesEnd({ kind: 'key', key: 'ArrowUp' }, END), true);
  assert.equal(gestureLeavesEnd({ kind: 'key', key: ' ', shift: true }, END), true);
  assert.equal(gestureLeavesEnd({ kind: 'key', key: ' ' }, END), false);
  assert.equal(gestureLeavesEnd({ kind: 'key', key: 'End' }, END), false);
});

test('a press on the scrollbar or a touch leaves only a view already off the end', () => {
  assert.equal(gestureLeavesEnd({ kind: 'scrollbar-press' }, END), false);
  assert.equal(gestureLeavesEnd({ kind: 'scrollbar-press' }, at(1200)), true);
  assert.equal(gestureLeavesEnd({ kind: 'touch-drag' }, at(1200)), true);
});

test('chords are the app’s, Shift+Space is a page up', () => {
  const k = (key, mods = {}) => ({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
  assert.equal(modifiedScrollKey(k('ArrowUp', { metaKey: true })), true);
  assert.equal(modifiedScrollKey(k('PageUp', { shiftKey: true })), true);
  assert.equal(modifiedScrollKey(k(' ', { shiftKey: true })), false);
  assert.equal(modifiedScrollKey(k('PageUp')), false);
});

test("a marked scroll is read as the app's once, and a clamped landing still matches", () => {
  const marks = scrollMarks();
  marks.mark(1500);
  assert.equal(marks.consume(1501, 1500), true);
  assert.equal(marks.consume(1501, 1500), false);
  // Pinning past the end lands on the end.
  marks.mark(99999);
  assert.equal(marks.consume(1500, 1500), true);
});

test('a match uses up the marks written before it', () => {
  const marks = scrollMarks();
  marks.mark(100);
  marks.mark(800);
  assert.equal(marks.consume(800, 1500), true);
  // The older one can't claim a scroll of yours later.
  assert.equal(marks.consume(100, 1500), false);
});
