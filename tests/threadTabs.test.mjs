import test from 'node:test';
import assert from 'node:assert/strict';
import { added, closed, follow, parseTabs, step } from '../src/nebula/threadTabs.ts';

test('opening a thread from a list turns the open tab to it, or goes to the tab it has', () => {
  assert.deepEqual(follow([], null, 'a:1'), ['a:1']);
  assert.deepEqual(follow(['a:1', 'a:2'], 'a:1', 'a:3'), ['a:3', 'a:2']);
  assert.deepEqual(follow(['a:1', 'a:2'], 'a:1', 'a:2'), ['a:1', 'a:2']);
  // What was open has no tab (it was archived): the new one gets its own.
  assert.deepEqual(follow(['a:1'], 'a:9', 'a:3'), ['a:1', 'a:3']);
});

test('a new tab goes right of the open one, and a thread has one tab', () => {
  assert.deepEqual(added(['a:1', 'a:2'], 'a:1', 'a:3'), ['a:1', 'a:3', 'a:2']);
  assert.deepEqual(added(['a:1', 'a:2'], 'a:1', 'a:2'), ['a:1', 'a:2']);
  assert.deepEqual(added([], null, 't:1'), ['t:1']);
});

test('closing the open tab opens the one after it, else before; closing another opens nothing', () => {
  assert.deepEqual(closed(['a:1', 'a:2', 'a:3'], 'a:2', 'a:2'), { tabs: ['a:1', 'a:3'], next: 'a:3' });
  assert.deepEqual(closed(['a:1', 'a:2'], 'a:2', 'a:2'), { tabs: ['a:1'], next: 'a:1' });
  assert.deepEqual(closed(['a:1', 'a:2'], 'a:1', 'a:2'), { tabs: ['a:1'], next: null });
  assert.deepEqual(closed(['a:1'], 'a:1', 'a:1'), { tabs: [], next: null });
  assert.deepEqual(closed(['a:1'], 'a:1', 'a:7'), { tabs: ['a:1'], next: null });
});

test('stepping goes round the ends, and nowhere with one tab', () => {
  assert.equal(step(['a:1', 'a:2', 'a:3'], 'a:3', 1), 'a:1');
  assert.equal(step(['a:1', 'a:2', 'a:3'], 'a:1', -1), 'a:3');
  assert.equal(step(['a:1'], 'a:1', 1), null);
  assert.equal(step(['a:1', 'a:2'], null, 1), null);
});

test('saved tabs that make no sense are left out', () => {
  assert.deepEqual(parseTabs('["a:1","t:2","a:1",3,"x:9","a:"]'), ['a:1', 't:2']);
  assert.deepEqual(parseTabs('{"a":1}'), []);
  assert.deepEqual(parseTabs('not json'), []);
  assert.deepEqual(parseTabs(null), []);
});
