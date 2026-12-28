import test from 'node:test';
import assert from 'node:assert/strict';
import { landed, liveSelection, readCheckpoint, relaunchTarget, scrollSpot, updatedTo } from '../src/nebula/updateRelaunch.ts';
import { allDrafts, draftFor, keepDraft, onDraftAdded, restoreDraft } from '../src/nebula/drafts.ts';

const MIN = 60_000;
const T = 1_000_000_000;

// ---- the checkpoint ----

const saved = {
  v: 1,
  at: T,
  version: '0.25.0',
  notes: ['Updates ask before they download'],
  selectedProject: 'p1',
  selectedSession: { Agent: 'a7' },
  view: 'settings',
  settingsTab: 'Updates',
  settingsProject: null,
  review: null,
  reviewFrom: null,
  compare: null,
  workspace: null,
  layout: { worktree: 'w1', arrangement: { root: { kind: 'split', dir: 'row', ratio: 0.4, a: { kind: 'card', id: 'c1', view: 'read' }, b: { kind: 'card', id: 'c2', view: 'terminal' } }, focus: 'c2' } },
  inspector: { open: true, tab: 'files', width: 340 },
  preview: { files: [{ path: '/r/a.html', kind: 'html' }], active: 0 },
  drafts: { a7: 'half a thought' },
  scroll: { c1: { n: 42, offset: 18 }, c2: { end: true } },
};

test('a checkpoint reads back as it was saved, through JSON', () => {
  assert.deepEqual(readCheckpoint(JSON.parse(JSON.stringify(saved)), T + 5000), saved);
});

test('a checkpoint over ten minutes old, or not one at all, reads as none', () => {
  assert.equal(readCheckpoint(saved, T + 10 * MIN + 1), null);
  assert.equal(readCheckpoint({ ...saved, v: 2 }, T), null);
  assert.equal(readCheckpoint({ ...saved, version: '' }, T), null);
  assert.equal(readCheckpoint(null, T), null);
  assert.equal(readCheckpoint('{}', T), null);
});

test("a bad field costs only itself: a view this build doesn't know opens the threads", () => {
  const read = readCheckpoint(
    { ...saved, view: 'garden', selectedSession: { Agent: 7 }, drafts: { a7: 'kept', a8: '   ', a9: 3 }, scroll: { c1: { n: 'x' }, c2: { end: true } }, layout: { worktree: 'w1' } },
    T,
  );
  assert.equal(read.view, 'sessions');
  assert.equal(read.selectedSession, null);
  assert.deepEqual(read.drafts, { a7: 'kept' });
  assert.deepEqual(read.scroll, { c2: { end: true } });
  assert.equal(read.layout, null);
  assert.equal(read.selectedProject, 'p1');
});

test("a workspace's page comes back as the same one, and without saying which as the threads", () => {
  const read = readCheckpoint({ ...saved, view: 'workspace', workspace: 'w7' }, T);
  assert.deepEqual([read.view, read.workspace], ['workspace', 'w7']);
  assert.equal(readCheckpoint({ ...saved, view: 'workspace' }, T).view, 'sessions');
});

test('a Read view at its end is saved as the end; scrolled up, as the first entry in view and its offset', () => {
  const rows = [
    { n: 1, top: 0 },
    { n: 2, top: 400 },
    { n: 3, top: 900 },
  ];
  assert.deepEqual(scrollSpot({ top: 1170, height: 800, content: 2000 }, rows), { end: true });
  assert.deepEqual(scrollSpot({ top: 380, height: 800, content: 2000 }, rows), { n: 2, offset: 20 });
  // Inside the last entry, nothing starts in view: that entry, above the top.
  assert.deepEqual(scrollSpot({ top: 950, height: 100, content: 2000 }, rows), { n: 3, offset: -50 });
});

test('reply-box drafts are all saved, and one put back reaches the box that shows it', () => {
  keepDraft('qa1', 'first');
  keepDraft('qa2', 'second');
  const kept = allDrafts();
  assert.equal(kept.qa1, 'first');
  assert.equal(kept.qa2, 'second');
  keepDraft('qa1', '');
  const heard = [];
  const off = onDraftAdded((id) => heard.push(id));
  restoreDraft('qa1', 'first');
  off();
  assert.equal(draftFor('qa1'), 'first');
  assert.deepEqual(heard, ['qa1']);
});

// ---- after ----

test("the toast names the version installed once it's the one running", () => {
  const raw = JSON.stringify({ version: '0.25.0', notes: ['A', 'B'] });
  assert.deepEqual(updatedTo(raw, '0.25.0'), { version: '0.25.0', notes: ['A', 'B'] });
  // The install didn't take: nothing to say.
  assert.equal(updatedTo(raw, '0.24.0'), null);
  // The browser preview has no version of its own.
  assert.deepEqual(updatedTo(raw, null), { version: '0.25.0', notes: ['A', 'B'] });
  assert.equal(updatedTo(null, '0.25.0'), null);
  assert.equal(updatedTo('not json', '0.25.0'), null);
});

// ---- one try per version ----

test('a relaunch that comes back on the old version is a failure; on the new one, an update', () => {
  assert.equal(landed('0.25.0', '0.24.0'), 'failed');
  assert.equal(landed('0.25.0', '0.25.0'), 'updated');
  assert.equal(landed(null, '0.24.0'), null);
  assert.equal(landed('0.25.0', null), null);
});

test("the relaunch's target counts for ten minutes after it's written", () => {
  const raw = JSON.stringify({ target: '0.25.0', at: T });
  assert.equal(relaunchTarget(raw, T + 9 * MIN), '0.25.0');
  assert.equal(relaunchTarget(raw, T + 10 * MIN + 1), null);
  assert.equal(relaunchTarget(JSON.stringify({ target: '0.25.0' }), T), null);
  assert.equal(relaunchTarget(null, T), null);
  assert.equal(relaunchTarget('nope', T), null);
});

test("a saved selection goes back only where its thread and project still exist", () => {
  const has = (ids) => (id) => ids.includes(id);
  const world = { project: has(['p1']), agent: has(['a7']), terminal: has(['t1']) };
  assert.deepEqual(liveSelection({ selectedProject: 'p1', selectedSession: { Agent: 'a7' } }, world), { selectedProject: 'p1', selectedSession: { Agent: 'a7' } });
  assert.deepEqual(liveSelection({ selectedProject: 'p1', selectedSession: { Terminal: 't1' } }, world), { selectedProject: 'p1', selectedSession: { Terminal: 't1' } });
  assert.deepEqual(liveSelection({ selectedProject: 'p9', selectedSession: { Agent: 'a8' } }, world), {});
  assert.deepEqual(liveSelection({ selectedProject: null, selectedSession: null }, world), {});
});
