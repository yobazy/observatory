import test from 'node:test';
import assert from 'node:assert/strict';
import { shownItems, threadCounts, toggleItem, wantAwake } from '../src/nebula/statusBar.ts';

test('every item shows until hidden, in bar order', () => {
  assert.deepEqual(shownItems({}), ['usage', 'threads', 'git', 'servers', 'awake', 'load', 'machines', 'nebula']);
  assert.deepEqual(shownItems({ statusBarHidden: ['git', 'awake'] }), ['usage', 'threads', 'servers', 'load', 'machines', 'nebula']);
});

test('toggleItem() hides a shown item and shows a hidden one', () => {
  assert.deepEqual(toggleItem({}, 'git'), ['git']);
  assert.deepEqual(toggleItem({ statusBarHidden: ['git', 'usage'] }, 'git'), ['usage']);
});

test('threadCounts() counts working and waiting, skipping archived', () => {
  const a = (status, archived = false) => ({ status, archived });
  assert.deepEqual(threadCounts([a('running'), a('running', true), a('needs_feedback'), a('finished')]), { working: 1, waiting: 1 });
});

test('keep awake holds in On, and in Auto only while something works', () => {
  assert.equal(wantAwake(undefined, 3), false);
  assert.equal(wantAwake('off', 3), false);
  assert.equal(wantAwake('on', 0), true);
  assert.equal(wantAwake('auto', 0), false);
  assert.equal(wantAwake('auto', 1), true);
});

