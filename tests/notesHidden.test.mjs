import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_MAX, noteOf, withNote } from '../src/nebula/branchNotes.ts';
import { sidebarList, withHidden } from '../src/nebula/hiddenProjects.ts';
import { pruned } from '../src/nebula/prune.ts';
import { getState, setState, sortedProjects, waitingAgents } from '../src/nebula/store.ts';
import { inboxFeed } from '../src/nebula/inboxFeed.ts';

const p = (repo, name = repo) => ({ repo_path: `/r/${repo}`, name });

// ---- a note on each branch ----

test('a note saved and read back keeps the rest of the prefs', () => {
  const prefs = {
    mode: 'dark',
    projectFolders: [{ id: 'f', name: 'Work', projects: ['/r/a'] }],
    ideas: [{ id: 'i1', text: 'try a cache' }],
    worktreeNotes: { '/r/b-wt/fix': 'waiting on review' },
  };
  const saved = withNote(prefs, '/r/a-wt/login', '  blocked on the API key; next: migrations \n');
  assert.equal(noteOf(saved, '/r/a-wt/login'), 'blocked on the API key; next: migrations');
  assert.deepEqual(saved, {
    mode: 'dark',
    projectFolders: [{ id: 'f', name: 'Work', projects: ['/r/a'] }],
    ideas: [{ id: 'i1', text: 'try a cache' }],
    worktreeNotes: { '/r/b-wt/fix': 'waiting on review', '/r/a-wt/login': 'blocked on the API key; next: migrations' },
  });
  assert.equal(prefs.worktreeNotes['/r/a-wt/login'], undefined, 'the prefs it was given are left alone');
});

test('an empty note takes the note away and leaves the others', () => {
  const prefs = { worktreeNotes: { '/r/a-wt/login': 'blocked', '/r/b-wt/fix': 'review' } };
  const cleared = withNote(prefs, '/r/a-wt/login', '   ');
  assert.deepEqual(cleared.worktreeNotes, { '/r/b-wt/fix': 'review' });
  assert.equal(noteOf(cleared, '/r/a-wt/login'), undefined);
  assert.equal(noteOf(cleared, undefined), undefined);
});

test('a long note is clipped', () => {
  assert.equal(noteOf(withNote({}, '/wt', 'x'.repeat(900)), '/wt').length, NOTE_MAX);
});

test("a note goes once its worktree is deleted; a hidden project once it's removed", () => {
  const s = {
    loaded: true,
    agents: {},
    projects: { p1: { id: 'p1', repo_path: '/r/a' } },
    worktrees: { w1: { id: 'w1', project_id: 'p1', path: '/r/a' }, w2: { id: 'w2', project_id: 'p1', path: '/r/a-wt/login' } },
  };
  const prefs = {
    mode: 'light',
    worktreeNotes: { '/r/a-wt/login': 'blocked', '/r/a-wt/gone': 'old' },
    hiddenProjects: { '/r/a': 5, '/r/removed': 6 },
  };
  const next = pruned(s, prefs);
  assert.deepEqual(next.worktreeNotes, { '/r/a-wt/login': 'blocked' });
  assert.deepEqual(next.hiddenProjects, { '/r/a': 5 });
  assert.equal(next.mode, 'light');
});

// ---- hidden projects ----

test('hidden projects are left out of the sidebar order and the ⌘ numbers, the last hidden first under Hidden', () => {
  const projects = [p('a'), p('b'), p('c'), p('d'), p('e')];
  let prefs = {
    projectFolders: [
      { id: 'f', name: 'Work', projects: ['/r/b', '/r/c'] },
      { id: 'g', name: 'Old', projects: ['/r/e'], collapsed: true },
    ],
  };
  prefs = withHidden(prefs, '/r/c', true, 100);
  prefs = withHidden(prefs, '/r/a', true, 200);
  const list = sidebarList(projects, prefs);
  assert.deepEqual(list.shown.map((x) => x.name), ['b', 'd', 'e']);
  assert.deepEqual(list.grouped.folders.map((g) => g.projects.map((x) => x.name)), [['b'], ['e']]);
  assert.deepEqual(list.grouped.loose.map((x) => x.name), ['d']);
  assert.deepEqual(list.keyed.map((x) => x.name), ['b', 'd'], "⌘1 is b, ⌘2 is d: a and c are hidden, e's folder is folded");
  assert.deepEqual(list.hidden.map((x) => x.name), ['a', 'c']);
  assert.equal(prefs.projectFolders[0].projects.includes('/r/c'), true, 'hiding keeps its folder');
});

test('unhiding puts a project back where it was', () => {
  const projects = [p('a'), p('b'), p('c')];
  const hid = withHidden({}, '/r/b', true, 100);
  assert.deepEqual(sidebarList(projects, hid).keyed.map((x) => x.name), ['a', 'c']);
  const back = withHidden(hid, '/r/b', false, 200);
  assert.deepEqual(back.hiddenProjects, {});
  const list = sidebarList(projects, back);
  assert.deepEqual(list.keyed.map((x) => x.name), ['a', 'b', 'c']);
  assert.deepEqual(list.hidden, []);
});

test("a hidden project's thread waiting on you is kept in the Inbox", () => {
  const prefs = withHidden({}, '/r/hidden', true, 100);
  setState({
    loaded: true,
    projects: {
      p1: { id: 'p1', name: 'live', repo_path: '/r/live', sort_order: 0 },
      p2: { id: 'p2', name: 'hidden', repo_path: '/r/hidden', sort_order: 1 },
    },
    worktrees: {
      w1: { id: 'w1', project_id: 'p1', path: '/r/live', branch: 'main', is_main: true, sort_order: 0 },
      w2: { id: 'w2', project_id: 'p2', path: '/r/hidden', branch: 'main', is_main: true, sort_order: 0 },
    },
    agents: {
      a1: { id: 'a1', worktree_id: 'w1', name: 'live ask', status: 'needs_feedback', archived: false, unseen: false, status_changed_at: 10, recent_prompts: [] },
      a2: { id: 'a2', worktree_id: 'w2', name: 'hidden ask', status: 'needs_feedback', archived: false, unseen: false, status_changed_at: 20, recent_prompts: [] },
    },
    terminals: {},
    machineOf: {},
    hubs: {},
    machineFilter: null,
    prefs,
  });
  const s = getState();
  assert.deepEqual(sidebarList(sortedProjects(s), s.prefs).keyed.map((x) => x.name), ['live']);
  const feed = inboxFeed(waitingAgents(s), [], []);
  assert.deepEqual(feed.map((r) => `${r.kind}:${r.agent.name}`), ['waiting:hidden ask', 'waiting:live ask']);
});
