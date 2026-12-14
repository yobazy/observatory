import test from 'node:test';
import assert from 'node:assert/strict';
import { Shelf, pageLeavesCopy } from '../src/nebula/exitShelf.ts';

const copy = (name) => ({ name, gone: false, remove() { this.gone = true; } });

test('pages leave one copy at a time: a second takes the first away', () => {
  const shelf = new Shelf();
  const usage = copy('usage');
  const settings = copy('settings');
  shelf.put('view', usage);
  shelf.put('view', settings);
  assert.equal(usage.gone, true);
  assert.equal(settings.gone, false);
  assert.equal(shelf.size, 1);
  assert.equal(shelf.take('view'), settings);
  assert.equal(shelf.size, 0);
});

test('a copy that finished leaving goes, and only takes its own key with it', () => {
  const shelf = new Shelf();
  const first = copy('first');
  const second = copy('second');
  shelf.put('menu', first);
  shelf.put('menu', second);
  shelf.done('menu', first);
  assert.equal(shelf.take('menu'), second);
});

test('a page leaves a copy only going back to the threads', () => {
  assert.equal(pageLeavesCopy('sessions'), true);
  assert.equal(pageLeavesCopy('settings'), false);
  assert.equal(pageLeavesCopy('inbox'), false);
});
