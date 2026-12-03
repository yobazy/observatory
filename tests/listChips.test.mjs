import test from 'node:test';
import assert from 'node:assert/strict';
import { chipProjects, parseChip } from '../src/nebula/listChips.ts';

const P = (id) => ({ id, repo_path: `/r/${id}`, name: id });
const projects = [P('a'), P('b'), P('c'), P('d')];
const base = { pinned: [], visits: [], active: {}, current: undefined };

test('Pinned keeps the list order, not the order you pinned them', () => {
  const got = chipProjects('pinned', projects, { ...base, pinned: ['c', 'a', 'gone'] });
  assert.deepEqual(got.map((p) => p.id), ['a', 'c']);
});

test('Recent lists newest first and skips removed projects', () => {
  const visits = [{ repo: '/r/c', at: 3 }, { repo: '/r/x', at: 2 }, { repo: '/r/a', at: 1 }];
  const got = chipProjects('recent', projects, { ...base, visits, current: projects[2] });
  assert.deepEqual(got.map((p) => p.id), ['c', 'a']);
});

test('Active lists only projects with an active thread', () => {
  const got = chipProjects('active', projects, { ...base, active: { b: 2, d: 0 } });
  assert.deepEqual(got.map((p) => p.id), ['b']);
});

test('parseChip forgets anything it does not know', () => {
  assert.equal(parseChip('active'), 'active');
  assert.equal(parseChip(''), null);
  assert.equal(parseChip('needs'), null);
  assert.equal(parseChip(null), null);
});
