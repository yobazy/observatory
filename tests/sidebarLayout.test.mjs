import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clickProject,
  foldAllInSearch,
  foldAllProjects,
  getSidebarPrefs,
  isOpen,
  openOnPick,
  parseSidebarPrefs,
  pinChange,
  projectsShut,
  setAllOpen,
  setOpen,
  showOnPick,
} from '../src/nebula/sidebarLayout.ts';

const DEFAULTS = { layout: 'river', page: 'threads', pinned: [], collapsed: [], expanded: [] };

test('Chats is remembered as the page', () => {
  assert.equal(parseSidebarPrefs(JSON.stringify({ page: 'chats' })).page, 'chats');
});

test('nothing saved, or something unreadable, reads as the river on Threads', () => {
  assert.deepEqual(parseSidebarPrefs(null), DEFAULTS);
  assert.deepEqual(parseSidebarPrefs('{not json'), DEFAULTS);
  assert.deepEqual(parseSidebarPrefs('[1,2]'), DEFAULTS);
});

test('a saved record keeps each field it understands and drops the rest', () => {
  assert.deepEqual(
    parseSidebarPrefs(JSON.stringify({ layout: 'columns', page: 'inbox', pinned: ['a', 3, 'b'], collapsed: ['c', null], expanded: ['d'], extra: 1 })),
    { layout: 'columns', page: 'inbox', pinned: ['a', 'b'], collapsed: ['c'], expanded: ['d'] },
  );
  assert.deepEqual(parseSidebarPrefs(JSON.stringify({ layout: 'sideways', page: 'elsewhere', pinned: 'a' })), DEFAULTS);
});

test('a list saved grouped by status, from before the rail, opens on the Inbox', () => {
  assert.equal(parseSidebarPrefs(JSON.stringify({ groupBy: 'status', rail: true })).page, 'inbox');
  assert.equal(parseSidebarPrefs(JSON.stringify({ groupBy: 'project' })).page, 'threads');
  assert.equal(parseSidebarPrefs(JSON.stringify({ groupBy: 'status', page: 'threads' })).page, 'threads');
});

test('the one project folded before each could fold on its own comes back folded', () => {
  assert.deepEqual(parseSidebarPrefs(JSON.stringify({ pinned: ['a'], folded: 'a' })), { ...DEFAULTS, pinned: ['a'], collapsed: ['a'] });
  assert.deepEqual(parseSidebarPrefs(JSON.stringify({ folded: null })).collapsed, []);
  // Once there's a list of its own, the old field is left alone.
  assert.deepEqual(parseSidebarPrefs(JSON.stringify({ folded: 'a', collapsed: ['b'] })).collapsed, ['b']);
});

test('by default the project you are in and the pinned ones are open, the rest shut', () => {
  const p = { ...DEFAULTS, pinned: ['b'] };
  assert.equal(isOpen(p, 'a', 'a'), true);
  assert.equal(isOpen(p, 'b', 'a'), true);
  assert.equal(isOpen(p, 'c', 'a'), false);
});

test('a project you fold stays folded, pinned or the one you are in; one you open stays open', () => {
  const p = { ...DEFAULTS, pinned: ['b'] };
  assert.equal(isOpen({ ...p, collapsed: ['a'] }, 'a', 'a'), false);
  assert.equal(isOpen({ ...p, collapsed: ['b'] }, 'b', 'a'), false);
  assert.equal(isOpen({ ...p, expanded: ['c'] }, 'c', 'a'), true);
  // Going elsewhere doesn't undo either.
  assert.equal(isOpen({ ...p, collapsed: ['b'] }, 'b', 'z'), false);
  assert.equal(isOpen({ ...p, expanded: ['c'] }, 'c', 'z'), true);
});

test('folding and opening remember only what differs from the default', () => {
  const p = { ...DEFAULTS, pinned: ['b'], expanded: ['c'] };
  assert.deepEqual(setOpen(p, 'c', 'a', false), { collapsed: ['c'], expanded: [] });
  assert.deepEqual(setOpen({ ...p, collapsed: ['b'] }, 'b', 'a', true), { collapsed: [], expanded: ['c'] });
  assert.deepEqual(setOpen(DEFAULTS, 'x', 'a', true), { collapsed: [], expanded: ['x'] });
  assert.deepEqual(setOpen({ ...DEFAULTS, collapsed: ['a'] }, 'a', 'a', true), { collapsed: [], expanded: [] });
});

test('every project folds or opens at once', () => {
  assert.deepEqual(setAllOpen(['a', 'b'], false), { collapsed: ['a', 'b'], expanded: [] });
  assert.deepEqual(setAllOpen(['a', 'b'], true), { collapsed: [], expanded: ['a', 'b'] });
});

test('clicking the project you are in folds it, and again opens it; another project opens as you go to it', () => {
  assert.deepEqual(clickProject(DEFAULTS, 'a', 'a'), { collapsed: ['a'], expanded: [] });
  assert.deepEqual(clickProject({ ...DEFAULTS, collapsed: ['a'] }, 'a', 'a'), { collapsed: [], expanded: [] });
  assert.deepEqual(clickProject({ ...DEFAULTS, collapsed: ['a', 'b'] }, 'b', 'a'), { collapsed: ['a'] });
  assert.deepEqual(openOnPick({ ...DEFAULTS, collapsed: ['a', 'b'] }, 'a'), { collapsed: ['b'] });
});

test('pinning a folded project opens it; unpinning leaves its fold alone', () => {
  assert.deepEqual(pinChange({ ...DEFAULTS, collapsed: ['a', 'b'] }, 'a'), { pinned: ['a'], collapsed: ['b'] });
  assert.deepEqual(pinChange({ ...DEFAULTS, pinned: ['a'], collapsed: ['b'] }, 'a'), { pinned: [] });
});

test('folding every project during a search is the search\'s own, and saves nothing', () => {
  const before = getSidebarPrefs();
  const asked = [];
  foldAllInSearch((open) => asked.push(open));
  foldAllProjects(['p1', 'p2'], true);
  assert.deepEqual(asked, [true]);
  assert.equal(getSidebarPrefs(), before);
  foldAllInSearch(null);
  foldAllProjects(['p1', 'p2'], false);
  assert.deepEqual(getSidebarPrefs().collapsed, ['p1', 'p2']);
});

test('projects fold away under Recent once it has enough, and stay as you leave them', () => {
  assert.equal(projectsShut(DEFAULTS, 6), false);
  assert.equal(projectsShut(DEFAULTS, 7), true);
  const kept = (projectsFolded) => parseSidebarPrefs(JSON.stringify({ projectsFolded }));
  assert.equal(projectsShut(kept(true), 0), true);
  assert.equal(projectsShut(kept(false), 30), false);
  assert.deepEqual(kept('yes'), DEFAULTS);
  // Beside a tasks column there's no Recent to stand in for them.
  assert.equal(projectsShut({ ...kept(true), layout: 'columns' }, 30), false);
});

test('going to a project itself opens the list it is in; going to a thread leaves that folded', () => {
  const folded = parseSidebarPrefs(JSON.stringify({ projectsFolded: true, collapsed: ['p1', 'p2'] }));
  assert.deepEqual(showOnPick(folded, 'p1'), { collapsed: ['p2'], projectsFolded: false });
  assert.deepEqual(openOnPick(folded, 'p1'), { collapsed: ['p2'] });
});
