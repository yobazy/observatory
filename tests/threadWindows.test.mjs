import test from 'node:test';
import assert from 'node:assert/strict';
import { daemonEvent, ownThreadIn } from '../src/nebula/ownThread.ts';
import { keptApart, SHARED } from '../src/nebula/ownStorage.ts';
import { closedEditors, mergeQueue } from '../src/nebula/queueMerge.ts';
import { heardWindow, inWindow, showsFilesOf, windowFocused, windowGone } from '../src/nebula/windowsOpen.ts';

const q = (id, text = id, more = {}) => ({ id, text, ...more });

test("only a thread window's address names a thread of its own", () => {
  assert.equal(ownThreadIn('?view=thread&thread=01A'), '01A');
  // A link to a thread on the web page is the whole app, on that thread.
  assert.equal(ownThreadIn('?thread=01A'), null);
  assert.equal(ownThreadIn('?view=board'), null);
  assert.equal(ownThreadIn('?view=thread'), null);
});

test("a thread window hears its own connection's events, not the main window's", () => {
  assert.equal(daemonEvent('nebula://event', null), 'nebula://event');
  assert.equal(daemonEvent('nebula://event', '01A'), 'nebula://event/thread-01A');
});

const store = (from = {}) => {
  const m = new Map(Object.entries(from));
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

test("a thread window's writes stay its own, except the shared records", () => {
  const real = store({ 'observatory.selection': 'main', 'observatory.queue': '{}' });
  const own = keptApart(real, SHARED);
  assert.equal(own.getItem('observatory.selection'), 'main');
  own.setItem('observatory.selection', 'mine');
  own.removeItem('observatory.queue');
  own.setItem('observatory.drafts', 'words');
  assert.equal(own.getItem('observatory.selection'), 'mine');
  assert.equal(own.getItem('observatory.queue'), null);
  assert.deepEqual(Object.fromEntries(real.m), { 'observatory.selection': 'main', 'observatory.queue': '{}', 'observatory.drafts': 'words' });
});

test('a prompt queued in a thread window joins what the main window has', () => {
  assert.deepEqual(mergeQueue([q('1')], [q('1')], [q('1'), q('2')]), [q('1'), q('2')]);
  // The main window queued one too, meanwhile.
  assert.deepEqual(mergeQueue([q('1'), q('3')], [q('1')], [q('1'), q('2')]), [q('1'), q('2'), q('3')]);
});

test("one the main window has sent doesn't come back", () => {
  assert.deepEqual(mergeQueue([], [q('1')], [q('1'), q('2')]), [q('2')]);
  assert.deepEqual(mergeQueue([q('2')], [q('1'), q('2')], [q('2'), q('1')]), [q('2')]);
  // Even one edited there after it went.
  assert.deepEqual(mergeQueue([], [q('1')], [q('1', 'new words')]), []);
});

test('removing, moving and editing there land here, and leave the rest as it is', () => {
  assert.deepEqual(mergeQueue([q('1'), q('2')], [q('1'), q('2')], [q('2')]), [q('2')]);
  assert.deepEqual(mergeQueue([q('1'), q('2')], [q('1'), q('2')], [q('2'), q('1')]), [q('2'), q('1')]);
  assert.deepEqual(mergeQueue([q('1')], [q('1')], [q('1', 'new')]), [q('1', 'new')]);
  assert.deepEqual(mergeQueue([q('1', '1', { held: true }), q('2')], [q('1'), q('2')], [q('1')]), [q('1', '1', { held: true })]);
});

test('a thread is on screen while a window shows it, and yours while that one has the focus', () => {
  heardWindow({ label: 'thread-1', thread: '1', focused: false });
  assert.equal(inWindow('1'), true);
  assert.equal(windowFocused('1'), false);
  heardWindow({ label: 'thread-1', thread: '1', focused: true });
  assert.equal(windowFocused('1'), true);
  assert.equal(windowFocused('2'), false);
  assert.equal(windowFocused(), true);
  windowGone('thread-1');
  assert.equal(inWindow('1'), false);
  assert.equal(windowFocused(), false);
});

test("an editor closed in a thread window lets the queue go on", () => {
  const open = [q('1', '1', { editing: 'thread-1' }), q('2')];
  // Opened there, then saved or cancelled there: the flag goes here too.
  assert.deepEqual(mergeQueue([q('1'), q('2')], [q('1'), q('2')], open), open);
  assert.deepEqual(mergeQueue(open, open, [q('1', 'new words'), q('2')]), [q('1', 'new words'), q('2')]);
  // Without taking off what was set here meanwhile.
  assert.deepEqual(mergeQueue([q('1', '1', { sending: true })], [q('1')], [q('1', 'new')]), [q('1', 'new', { sending: true })]);
});

test("a window that's gone leaves none of its messages open to edit", () => {
  const queue = { a: [q('1', '1', { editing: 'thread-1' }), q('2')], b: [q('3', '3', { editing: 'main' })] };
  assert.deepEqual(closedEditors(queue, 'thread-1'), { a: [q('1'), q('2')], b: queue.b });
  assert.equal(closedEditors(queue, 'thread-9'), null);
});

test('files a thread shows open in its own window, not in every one', () => {
  // In a thread's window: its own only.
  assert.equal(showsFilesOf('a', 'a', 'a'), true);
  assert.equal(showsFilesOf('b', 'a', 'a'), false);
  // In the main window: all but a thread's in a window, unless it's open here.
  heardWindow({ label: 'thread-a', thread: 'a', focused: false });
  assert.equal(showsFilesOf('b', null, null), true);
  assert.equal(showsFilesOf('a', null, 'b'), false);
  assert.equal(showsFilesOf('a', null, 'a'), true);
  windowGone('thread-a');
  assert.equal(showsFilesOf('a', null, 'b'), true);
});
