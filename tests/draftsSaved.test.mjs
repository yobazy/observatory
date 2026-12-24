// Drafts kept on the device across a restart (drafts.ts). Each import with
// a new query is the app starting again over the same storage.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

const KEY = 'observatory.drafts';
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
});

let run = 0;
const launch = () => import(`../src/nebula/drafts.ts?run=${++run}`);
const saved = () => JSON.parse(store.get(KEY) ?? '{}');

test('typing is saved a moment after you stop, and is back after a restart', async (t) => {
  store.clear();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await launch();
  app.keepDraft('a1', 'half a thought');
  app.keepDraft('a1', 'half a thought, and the rest');
  t.mock.timers.tick(249);
  assert.equal(store.get(KEY), undefined);
  t.mock.timers.tick(1);
  assert.equal(saved().a1.text, 'half a thought, and the rest');
  const again = await launch();
  assert.equal(again.draftFor('a1'), 'half a thought, and the rest');
});

test('a sent draft is gone from storage at once and never comes back', async (t) => {
  store.clear();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await launch();
  app.keepDraft('a1', 'ship it');
  t.mock.timers.tick(250);
  assert.equal(saved().a1.text, 'ship it');
  // Sending empties the box: written now, not after the pause, so quitting
  // or crashing right after sending can't bring it back.
  app.keepDraft('a1', 'ship it, now');
  app.keepDraft('a1', '');
  assert.equal(store.get(KEY), undefined);
  t.mock.timers.tick(1000);
  assert.equal(store.get(KEY), undefined);
  const again = await launch();
  assert.equal(again.draftFor('a1'), '');
});

test('saving now writes what is waiting, as the window goes or before a relaunch', async (t) => {
  store.clear();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await launch();
  app.keepDraft('a2', 'typed just before quitting');
  app.saveDrafts();
  assert.equal(saved().a2.text, 'typed just before quitting');
});

test("a write leaves another window's drafts as they are", async (t) => {
  store.clear();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await launch();
  app.keepDraft('mine', 'here');
  // Another window saves a draft of its own after this one loaded.
  store.set(KEY, JSON.stringify({ theirs: { text: 'there', at: Date.now() } }));
  app.saveDrafts();
  assert.deepEqual(Object.keys(saved()).sort(), ['mine', 'theirs']);
});

test('a draft sent from another window is gone here too, and its new drafts show up', async (t) => {
  store.clear();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const heard = {};
  globalThis.addEventListener = (type, fn) => (heard[type] = fn);
  try {
    store.set(KEY, JSON.stringify({ a1: { text: 'shared draft', at: Date.now() } }));
    const app = await launch();
    assert.equal(app.draftFor('a1'), 'shared draft');
    // The other window sends it, and starts one on another thread.
    store.set(KEY, JSON.stringify({ a2: { text: 'begun over there', at: Date.now() } }));
    heard.storage({ key: KEY });
    assert.equal(app.draftFor('a1'), '');
    assert.equal(app.draftFor('a2'), 'begun over there');
  } finally {
    delete globalThis.addEventListener;
  }
});

test('a draft left a month on a thread you never went back to is let go', async () => {
  const day = 24 * 3600_000;
  store.clear();
  store.set(KEY, JSON.stringify({ old: { text: 'from long ago', at: Date.now() - 31 * day }, recent: { text: 'from last week', at: Date.now() - 7 * day } }));
  const app = await launch();
  assert.equal(app.draftFor('old'), '');
  assert.equal(app.draftFor('recent'), 'from last week');
  // It leaves storage with the next write, so old drafts don't pile up there.
  app.keepDraft('new', 'from today');
  app.saveDrafts();
  assert.deepEqual(Object.keys(saved()).sort(), ['new', 'recent']);
});

test('a draft added from outside the box is saved and survives a restart too', async (t) => {
  store.clear();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await launch();
  app.addToDraft('a3', '/r/shot.png');
  t.mock.timers.tick(250);
  const again = await launch();
  assert.equal(again.draftFor('a3'), '/r/shot.png');
});

test('an attached picture is still attached after a restart', async (t) => {
  store.clear();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await launch();
  app.keepDraft('a4', 'why is this');
  app.attachToDraft('a4', ['/r/shot.png']);
  t.mock.timers.tick(250);
  const again = await launch();
  assert.equal(again.draftFor('a4'), 'why is this /r/shot.png');
  assert.deepEqual(again.filesFor('a4'), ['/r/shot.png']);
});

mock.reset();
