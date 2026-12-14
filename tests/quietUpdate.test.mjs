import test from 'node:test';
import assert from 'node:assert/strict';
import { installMode, quietMoment, readCheckpoint, scrollSpot, updatedTo } from '../src/nebula/quietUpdate.ts';
import { allDrafts, draftFor, keepDraft, onDraftAdded, restoreDraft } from '../src/nebula/drafts.ts';

const MIN = 60_000;
const T = 1_000_000_000;

/** A window in use: up for an hour, focused, typed into a second ago. */
const busy = {
  now: T,
  launchedAt: T - 60 * MIN,
  hidden: false,
  focused: true,
  blurredAt: null,
  lastInputAt: T - 1000,
  lastTerminalAt: 0,
  lastResizeAt: 0,
  pointerDown: false,
  composers: [],
  dialogOpen: false,
};

// ---- the quiet moment ----

test('a focused window in use waits; two minutes without a key or a click is quiet', () => {
  assert.deepEqual(quietMoment(busy), { go: 'wait', why: 'in use' });
  assert.deepEqual(quietMoment({ ...busy, lastInputAt: T - 2 * MIN + 1 }), { go: 'wait', why: 'in use' });
  assert.deepEqual(quietMoment({ ...busy, lastInputAt: T - 2 * MIN }), { go: 'now' });
});

test('a window closed to the menu bar is quiet at once', () => {
  assert.deepEqual(quietMoment({ ...busy, hidden: true, focused: false, blurredAt: T - 1000 }), { go: 'now' });
});

test('another app in front counts after 30 seconds, and only with nothing moved over the window since', () => {
  const behind = { ...busy, focused: false, lastInputAt: T - MIN };
  assert.deepEqual(quietMoment({ ...behind, blurredAt: T - 10_000 }), { go: 'wait', why: 'in use' });
  assert.deepEqual(quietMoment({ ...behind, blurredAt: T - 30_000 }), { go: 'now' });
  // Scrolled over while another app had focus: still being read.
  assert.deepEqual(quietMoment({ ...behind, blurredAt: T - 5 * MIN, lastInputAt: T - 20_000 }), { go: 'wait', why: 'in use' });
});

test('never in the first minute after a launch, even with the window closed', () => {
  const away = { ...busy, hidden: true, focused: false, lastInputAt: 0 };
  assert.deepEqual(quietMoment({ ...away, launchedAt: T - 59_000 }), { go: 'wait', why: 'launching' });
  assert.deepEqual(quietMoment({ ...away, launchedAt: T - 60_000 }), { go: 'now' });
});

test('text in a composer on screen holds it, however long you have been away', () => {
  const away = { ...busy, hidden: true, lastInputAt: 0 };
  const held = { go: 'wait', why: 'unsent' };
  assert.deepEqual(quietMoment({ ...away, composers: [{ kind: 'box', text: 'half a thought', shown: true }] }), held);
  assert.deepEqual(quietMoment({ ...away, composers: [{ kind: 'field', text: 'retry', shown: true }] }), held);
  assert.deepEqual(quietMoment({ ...away, composers: [{ kind: 'quick', text: 'call the bank', shown: true }] }), held);
});

test("a saved draft in a thread that isn't on screen, or Quick entry's closed with text, lets it through", () => {
  const away = { ...busy, hidden: true, lastInputAt: 0 };
  const composers = [
    { kind: 'draft', text: 'half a thought', shown: false },
    { kind: 'quick', text: 'call the bank', shown: false },
    // An empty box on screen, or one holding only spaces.
    { kind: 'box', text: '  \n', shown: true },
  ];
  assert.deepEqual(quietMoment({ ...away, composers }), { go: 'now' });
});

test('an open dialog, sheet or menu holds it', () => {
  assert.deepEqual(quietMoment({ ...busy, lastInputAt: 0, dialogOpen: true }), { go: 'wait', why: 'dialog' });
});

test('a key typed into a terminal in the last two minutes holds it, even from behind another app', () => {
  const away = { ...busy, focused: false, blurredAt: T - 5 * MIN, lastInputAt: T - 5 * MIN };
  assert.deepEqual(quietMoment({ ...away, lastTerminalAt: T - 2 * MIN + 1 }), { go: 'wait', why: 'terminal' });
  assert.deepEqual(quietMoment({ ...away, lastTerminalAt: T - 2 * MIN }), { go: 'now' });
});

test('a held button or a resize under way holds it', () => {
  const idle = { ...busy, lastInputAt: 0 };
  assert.deepEqual(quietMoment({ ...idle, pointerDown: true }), { go: 'wait', why: 'dragging' });
  assert.deepEqual(quietMoment({ ...idle, lastResizeAt: T - 1000 }), { go: 'wait', why: 'dragging' });
  assert.deepEqual(quietMoment({ ...idle, lastResizeAt: T - 2000 }), { go: 'now' });
});

test('updates install at a quiet moment unless Ask me first is chosen', () => {
  assert.equal(installMode({}), 'quiet');
  assert.equal(installMode({ installUpdates: 'quiet' }), 'quiet');
  assert.equal(installMode({ installUpdates: 'ask' }), 'ask');
});

// ---- the checkpoint ----

const saved = {
  v: 1,
  at: T,
  version: '0.25.0',
  notes: ['Updates apply themselves at a quiet moment'],
  selectedProject: 'p1',
  selectedSession: { Agent: 'a7' },
  view: 'settings',
  settingsTab: 'Updates',
  settingsProject: null,
  review: null,
  reviewFrom: null,
  compare: null,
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
