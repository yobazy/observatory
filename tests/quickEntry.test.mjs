import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  QUICK_ENTRY_DEFAULT,
  hotkeyFromKeys,
  hotkeyLabel,
  hotkeyPlan,
  wantedHotkeys,
  takeAt,
  typed,
  atQuery,
  matchProjects,
  keyAction,
  routeOf,
  fallbackProject,
  liveTarget,
  readDraft,
  ASSISTANT,
} from '../src/nebula/quickEntry.ts';
import { settingDefaults, isChanged, resetFor } from '../src/nebula/settingsChanged.ts';
import { QUICK_CAPTURE_DEFAULT } from '../src/nebula/quickCapture.ts';

const press = (p) => ({ code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...p });
const key = (k, mods = {}) => ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

// ---- the hotkey: registered at start, re-registered when changed, off unregisters ----

test('at start, Quick entry registers ⌃⌥Space and quick capture its own hotkey', () => {
  const wanted = wantedHotkeys({ quickCapture: QUICK_CAPTURE_DEFAULT, quickEntry: QUICK_ENTRY_DEFAULT });
  assert.deepEqual(hotkeyPlan([], wanted), {
    unregister: [],
    register: [
      { key: 'Control+Alt+Space', action: 'entry' },
      { key: 'Control+Alt+N', action: 'capture' },
    ],
  });
});

test('changing the Quick entry hotkey in Settings drops the old one and registers the new, leaving quick capture alone', () => {
  const before = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'Control+Alt+Space' });
  const after = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'Shift+Command+K' });
  assert.deepEqual(hotkeyPlan(before, after), {
    unregister: ['Control+Alt+Space'],
    register: [{ key: 'Shift+Command+K', action: 'entry' }],
  });
});

test('turning Quick entry off unregisters it and registers nothing', () => {
  const before = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'Control+Alt+Space' });
  const after = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'off' });
  assert.deepEqual(after, [{ key: 'Control+Alt+N', action: 'capture' }]);
  assert.deepEqual(hotkeyPlan(before, after), { unregister: ['Control+Alt+Space'], register: [] });
  // Both off: everything goes.
  assert.deepEqual(hotkeyPlan(after, wantedHotkeys({ quickCapture: 'off', quickEntry: 'off' })), { unregister: ['Control+Alt+N'], register: [] });
});

test('when both hotkeys are the same keys Quick entry has them, and a move between them re-registers the key', () => {
  const clash = wantedHotkeys({ quickCapture: 'Control+Alt+Space', quickEntry: 'control+option+space' });
  assert.deepEqual(clash, [{ key: 'control+option+space', action: 'entry' }]);
  // The same key now doing the other thing is dropped and registered again.
  const was = [{ key: 'Control+Alt+Space', action: 'capture' }];
  const now = [{ key: 'Control+Alt+Space', action: 'entry' }];
  assert.deepEqual(hotkeyPlan(was, now), { unregister: ['Control+Alt+Space'], register: now });
});

test('the Quick entry row is unchanged at ⌃⌥Space and changed when off or set to another, and putting it back clears the pref', () => {
  const defaults = settingDefaults([]);
  const at = (prefs) => isChanged(defaults, 'quick-entry', { prefs, settings: {}, layout: 'river' });
  assert.equal(at({}), false);
  assert.equal(at({ quickEntry: 'Control+Alt+Space' }), false);
  // One set by hand, the old ⌥Space among them, stays and counts as changed.
  assert.equal(at({ quickEntry: 'Alt+Space' }), true);
  assert.equal(at({ quickEntry: 'off' }), true);
  assert.equal(at({ quickEntry: 'Shift+Command+K' }), true);
  assert.deepEqual(resetFor(defaults, 'quick-entry', { prefs: { quickEntry: 'off' }, settings: {}, layout: 'river' }), { kind: 'prefs', prefs: { quickEntry: undefined } });
});

// ---- recording a hotkey, and writing it as macOS does ----

const recorded = JSON.parse(readFileSync(new URL('./fixtures/hotkeys/recorded.json', import.meta.url), 'utf8'));

test('a key press with ⌃, ⌥ or ⌘ records the hotkey the plugin takes, written as macOS writes it', () => {
  for (const c of recorded.cases) {
    assert.deepEqual(hotkeyFromKeys(press(c.press)), { hotkey: c.hotkey }, c.hotkey);
    assert.equal(hotkeyLabel(c.hotkey), c.label, c.hotkey);
  }
});

test('recording waits through modifiers and refuses a bare key, ⇧ with a key, and keys the plugin lacks', () => {
  assert.deepEqual(hotkeyFromKeys(press({ code: 'AltLeft', altKey: true })), { waiting: true });
  assert.deepEqual(hotkeyFromKeys(press({ code: 'MetaRight', metaKey: true })), { waiting: true });
  assert.match(hotkeyFromKeys(press({ code: 'KeyK' })).error, /Hold ⌃, ⌥ or ⌘/);
  assert.match(hotkeyFromKeys(press({ code: 'KeyK', shiftKey: true })).error, /Hold ⌃, ⌥ or ⌘/);
  assert.match(hotkeyFromKeys(press({ code: 'IntlRo', altKey: true })).error, /can't be a hotkey/);
});

test('a hotkey written in Settings older ways reads the same: Option, Super and Off', () => {
  assert.equal(hotkeyLabel('Option+Super+N'), '⌥⌘N');
  assert.equal(hotkeyLabel('Command+Control+Space'), '⌃⌘Space');
  assert.equal(hotkeyLabel('off'), 'Off');
});

// ---- targets and @project ----

const targets = {
  projects: [
    { id: 'p-api', name: 'demo-api', key: 1 },
    { id: 'p-web', name: 'demo-web', key: 2 },
    { id: 'p-plant', name: 'plantwise', key: null },
  ],
  assistant: 'Lead',
  fallback: 'p-web',
};
const noLead = { ...targets, assistant: null };

test('a leading @project and a space picks the project and leaves the message', () => {
  assert.deepEqual(takeAt('@plantwise fix the cart total', targets.projects), {
    target: { kind: 'project', id: 'p-plant' },
    text: 'fix the cart total',
  });
  // A start only one project's name begins with is enough; case doesn't matter.
  assert.deepEqual(takeAt('@PLANT check prices', targets.projects), { target: { kind: 'project', id: 'p-plant' }, text: 'check prices' });
  assert.deepEqual(takeAt('@demo-web ', targets.projects), { target: { kind: 'project', id: 'p-web' }, text: '' });
  // Part of just one name, when none starts with it: what the box suggests first.
  assert.deepEqual(takeAt('@web add a route', targets.projects), { target: { kind: 'project', id: 'p-web' }, text: 'add a route' });
});

test('an @ that names no one project is left in the message', () => {
  assert.equal(takeAt('@demo refactor', targets.projects), null, 'two projects start with demo');
  assert.equal(takeAt('@nobody hi', targets.projects), null);
  assert.equal(takeAt('@o hi', targets.projects), null, 'part of two names');
  assert.equal(takeAt('mail me@demo-web later', targets.projects), null, 'only a leading @');
  assert.equal(takeAt('@demo-web', targets.projects), null, 'not until the space');
});

test('typing @project and a space in the box switches the chip and clears the token', () => {
  const d = { text: '', target: ASSISTANT };
  assert.deepEqual(typed('@demo-api add a health route', d, targets), { text: 'add a health route', target: { kind: 'project', id: 'p-api' } });
  assert.deepEqual(typed('hello', d, targets), { text: 'hello', target: ASSISTANT });
});

test('an @ being typed suggests the name first, then names starting with it, then ones holding it', () => {
  assert.equal(atQuery('@we'), 'we');
  assert.equal(atQuery('@'), '');
  assert.equal(atQuery('@we x'), null);
  assert.deepEqual(matchProjects('demo', targets.projects).map((p) => p.id), ['p-api', 'p-web']);
  assert.deepEqual(matchProjects('web', targets.projects).map((p) => p.id), ['p-web']);
  assert.deepEqual(matchProjects('demoapi', targets.projects).map((p) => p.id), ['p-api']);
});

// ---- Enter sends to the right place, Esc keeps the draft ----

test('Enter sends to the assistant when one runs, and ⌘Enter opens it too', () => {
  const d = { text: '  what is left on the release?  ', target: ASSISTANT };
  assert.deepEqual(keyAction(key('Enter'), d, targets), {
    do: 'send',
    text: 'what is left on the release?',
    route: { to: 'assistant', line: 'Sends to Lead.' },
    open: false,
  });
  assert.equal(keyAction(key('Enter', { metaKey: true }), d, targets).open, true);
});

test('Enter to the assistant with none running starts a task in the last project used, and says so first', () => {
  const d = { text: 'tidy the README', target: ASSISTANT };
  assert.deepEqual(keyAction(key('Enter'), d, noLead).route, {
    to: 'project',
    id: 'p-web',
    line: 'No assistant running: this starts a task in demo-web.',
    fellBack: true,
  });
  assert.deepEqual(routeOf(ASSISTANT, { ...noLead, projects: [], fallback: null }).to, 'nowhere');
});

test('Enter to a project starts a task in it', () => {
  const d = { text: 'add a health route', target: { kind: 'project', id: 'p-api' } };
  assert.deepEqual(keyAction(key('Enter'), d, targets).route, { to: 'project', id: 'p-api', line: 'Starts a task in demo-api.', fellBack: false });
});

test('Enter sends nothing from an empty box or a half-typed @, and ⇧Enter is a new line', () => {
  assert.equal(keyAction(key('Enter'), { text: '   ', target: ASSISTANT }, targets), null);
  assert.equal(keyAction(key('Enter'), { text: '@dem', target: ASSISTANT }, targets), null);
  assert.equal(keyAction(key('Enter', { shiftKey: true }), { text: 'two\nlines', target: ASSISTANT }, targets), null);
  assert.equal(keyAction(key('Enter', { isComposing: true }), { text: 'かな', target: ASSISTANT }, targets), null);
});

test('Esc closes the box and keeps the draft, target and all, for next time', () => {
  const d = { text: 'half a thought', target: { kind: 'project', id: 'p-plant' } };
  assert.deepEqual(keyAction(key('Escape'), d, targets), { do: 'close', keep: d });
  // Kept across a restart too: what's saved reads back the same.
  assert.deepEqual(readDraft(JSON.stringify(d)), d);
});

test('⌘0 picks the assistant and ⌘1–9 the sidebar\'s numbered projects; Tab finishes an @', () => {
  const d = { text: 'x', target: ASSISTANT };
  assert.deepEqual(keyAction(key('2', { metaKey: true }), d, targets), { do: 'draft', draft: { text: 'x', target: { kind: 'project', id: 'p-web' } } });
  assert.deepEqual(keyAction(key('0', { metaKey: true }), { ...d, target: { kind: 'project', id: 'p-web' } }, targets).draft.target, ASSISTANT);
  assert.equal(keyAction(key('3', { metaKey: true }), d, targets), null, 'no project has ⌘3');
  assert.deepEqual(keyAction(key('Tab'), { text: '@plan', target: ASSISTANT }, targets), { do: 'draft', draft: { text: '', target: { kind: 'project', id: 'p-plant' } } });
  assert.equal(keyAction(key('Tab'), { text: 'no at', target: ASSISTANT }, targets), null);
});

test('the last project used is the one open in the main window, else Quick entry\'s last, else the first', () => {
  const projects = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(fallbackProject({ selected: 'b', lastQuick: 'c', projects }), 'b');
  assert.equal(fallbackProject({ selected: null, lastQuick: 'c', projects }), 'c');
  assert.equal(fallbackProject({ selected: 'gone', lastQuick: 'gone-too', projects }), 'a');
  assert.equal(fallbackProject({ selected: null, lastQuick: null, projects: [] }), null);
});

test('a draft for a project removed since goes back to the assistant; a broken one reads as empty', () => {
  assert.deepEqual(liveTarget({ kind: 'project', id: 'gone' }, targets), ASSISTANT);
  assert.deepEqual(liveTarget({ kind: 'project', id: 'p-api' }, targets), { kind: 'project', id: 'p-api' });
  assert.deepEqual(readDraft('{not json'), { text: '', target: ASSISTANT });
  assert.deepEqual(readDraft(JSON.stringify({ text: 'hi', target: { kind: 'project' } })), { text: 'hi', target: ASSISTANT });
  assert.deepEqual(readDraft(null), { text: '', target: ASSISTANT });
});
