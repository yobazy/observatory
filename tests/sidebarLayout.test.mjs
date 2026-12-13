import test from 'node:test';
import assert from 'node:assert/strict';
import { clickProject, isOpen, parseSidebarPrefs } from '../src/nebula/sidebarLayout.ts';

const DEFAULTS = { layout: 'river', page: 'threads', pinned: [], folded: null };

test('nothing saved, or something unreadable, reads as the river on Threads', () => {
  assert.deepEqual(parseSidebarPrefs(null), DEFAULTS);
  assert.deepEqual(parseSidebarPrefs('{not json'), DEFAULTS);
  assert.deepEqual(parseSidebarPrefs('[1,2]'), DEFAULTS);
});

test('a saved record keeps each field it understands and drops the rest', () => {
  assert.deepEqual(
    parseSidebarPrefs(JSON.stringify({ layout: 'columns', page: 'inbox', pinned: ['a', 3, 'b'], folded: 'a', extra: 1 })),
    { layout: 'columns', page: 'inbox', pinned: ['a', 'b'], folded: 'a' },
  );
  assert.deepEqual(parseSidebarPrefs(JSON.stringify({ layout: 'sideways', page: 'elsewhere', pinned: 'a' })), DEFAULTS);
});

test('a list saved grouped by status, from before the rail, opens on the Inbox', () => {
  assert.equal(parseSidebarPrefs(JSON.stringify({ groupBy: 'status', rail: true })).page, 'inbox');
  assert.equal(parseSidebarPrefs(JSON.stringify({ groupBy: 'project' })).page, 'threads');
  assert.equal(parseSidebarPrefs(JSON.stringify({ groupBy: 'status', page: 'threads' })).page, 'threads');
});

test('the project you are in is open until you fold it; pinned ones stay open', () => {
  const p = { ...DEFAULTS, pinned: ['b'] };
  assert.equal(isOpen(p, 'a', 'a'), true);
  assert.equal(isOpen(p, 'b', 'a'), true);
  assert.equal(isOpen(p, 'c', 'a'), false);
  assert.equal(isOpen({ ...p, folded: 'a' }, 'a', 'a'), false);
});

test('clicking the project you are in folds it, and again opens it; another project opens unfolded', () => {
  assert.deepEqual(clickProject(DEFAULTS, 'a', 'a'), { folded: 'a' });
  assert.deepEqual(clickProject({ ...DEFAULTS, folded: 'a' }, 'a', 'a'), { folded: null });
  assert.deepEqual(clickProject({ ...DEFAULTS, folded: 'a' }, 'b', 'a'), { folded: null });
});
